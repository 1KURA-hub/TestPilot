import asyncio
import json
import re
import secrets
import traceback
from contextlib import asynccontextmanager
from decimal import Decimal
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import WatchError

from faults import SANDBOX_PATTERN, TTL, get_faults, internal, redis, state_key

templates = Jinja2Templates(directory="templates")


@asynccontextmanager
async def lifespan(app: FastAPI):
    yield
    await redis.aclose()


app = FastAPI(openapi_url=None, lifespan=lifespan)
app.include_router(internal)


@app.get("/health")
async def health():
    await redis.ping()
    return {"status": "ok"}


class Login(BaseModel):
    username: str
    password: str


class Token(BaseModel):
    token: str


class Product(BaseModel):
    sku_id: int
    name: str
    price: int
    stock: int


catalog = {
    1: Product(sku_id=1, name="帆布包", price=100, stock=1000),
    2: Product(sku_id=2, name="笔记本", price=50, stock=500),
    3: Product(sku_id=3, name="机械键盘", price=1000, stock=100),
}


class Coupon(BaseModel):
    model_config = ConfigDict(extra="forbid")
    coupon_code: str
    amount: Decimal = Field(gt=0, decimal_places=2, max_digits=12)


class Discount(BaseModel):
    valid: bool
    discount: float
    payable: float


def discounted(amount: Decimal, code: str | None) -> Decimal:
    if code is None:
        return amount
    if code != "SAVE10" or amount < 100:
        raise HTTPException(400, "SAVE10 requires an amount of at least 100 and cannot be stacked")
    return (amount * Decimal("0.90")).quantize(Decimal("0.01"))


class OrderInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    sku_id: int
    quantity: int = Field(ge=1, le=99)
    coupon_code: str | None = None


class OrderInputV2(OrderInput):
    currency: str = Field(min_length=1, pattern=r"\S")


class OrderData(BaseModel):
    order_id: str
    total_amount: float
    status: Literal["pending", "paid"]


class OrderDataV2(OrderData):
    total_amount: float = Field(serialization_alias="totalAmount")


class OrderResp(BaseModel):
    data: OrderData


class OrderRespV2(BaseModel):
    data: OrderDataV2


async def authorized(
    request: Request,
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))],
) -> str:
    key = request.state.key
    token = await redis.hget(key, "token")
    if not auth or not token or not secrets.compare_digest(auth.credentials, token):
        raise HTTPException(401, "Invalid token", headers={"WWW-Authenticate": "Bearer"})
    return token


Bearer = Annotated[str, Depends(authorized)]


def order_total(body: OrderInput, inject_error: bool) -> Decimal:
    if inject_error:
        raise RuntimeError("Injected order_500 during order calculation")
    product = catalog.get(body.sku_id)
    if not product:
        raise HTTPException(404, "Unknown SKU")
    amount = Decimal(product.price * body.quantity)
    if amount > 50000:
        raise HTTPException(400, "Order amount exceeds 50000")
    return discounted(amount, body.coupon_code)


async def save_order(key: str, token: str, body: OrderInput, order: dict):
    stock_field = f"stock:{body.sku_id}"
    async with redis.pipeline() as pipe:
        while True:
            try:
                await pipe.watch(key)
                current, stock = await pipe.hmget(key, "token", stock_field)
                if current != token:
                    raise HTTPException(401, "Session expired")
                available = int(stock) if stock is not None else catalog[body.sku_id].stock
                if body.quantity > available:
                    raise HTTPException(409, "Insufficient stock")
                pipe.multi()
                pipe.hset(key, mapping={
                    stock_field: available - body.quantity,
                    f"order:{order['order_id']}": json.dumps(order),
                })
                pipe.expire(key, TTL)
                await pipe.execute()
                return
            except WatchError:
                continue


async def load_order(connection, key: str, id: str) -> dict:
    stored = await connection.hget(key, f"order:{id}")
    if stored is None:
        raise HTTPException(404, "Order not found")
    return json.loads(stored)


def store_api(v2: bool) -> FastAPI:
    # Keep route validation and the sandbox's live specification on the same models.
    store = FastAPI(
        title="AITP 靶场", version="2.0" if v2 else "1.0", servers=[{"url": "."}],
        root_path_in_servers=False, docs_url=None, redoc_url=None,
    )
    order_input = OrderInputV2 if v2 else OrderInput
    order_response = OrderRespV2 if v2 else OrderResp

    @store.post("/api/auth/token")
    async def login(request: Request, body: Login) -> Token:
        if (body.username, body.password) != ("demo", "demo123"):
            raise HTTPException(401, "Invalid credentials")
        key = request.state.key
        async with redis.pipeline() as pipe:
            pipe.hsetnx(key, "token", secrets.token_urlsafe(32))
            pipe.expire(key, TTL)
            pipe.hget(key, "token")
            _, _, token = await pipe.execute()
        return Token(token=token)

    @store.get("/api/products")
    async def products(request: Request) -> list[Product]:
        stocks = await redis.hmget(request.state.key, [f"stock:{sku}" for sku in catalog])
        return [
            product.model_copy(update={"stock": int(stock)}) if stock is not None else product
            for product, stock in zip(catalog.values(), stocks)
        ]

    @store.post("/api/coupons/validate")
    async def validate_coupon(body: Coupon) -> Discount:
        total = discounted(body.amount, body.coupon_code)
        return Discount(valid=True, discount=float(body.amount - total), payable=float(total))

    @store.post("/api/orders", status_code=201, response_model=order_response)
    async def create_order(request: Request, body: order_input, token: Bearer):
        flags = request.state.faults
        if flags.boundary_bug and body.quantity == 99:
            raise HTTPException(422, "Quantity must be less than 99")
        try:
            total = order_total(body, flags.order_500)
        except RuntimeError as exc:
            return JSONResponse({"detail": str(exc), "stack": traceback.format_exc()}, status_code=500)
        order = {"order_id": uuid4().hex, "total_amount": float(total), "status": "pending"}
        await save_order(request.state.key, token, body, order)
        return {"data": order}

    @store.get("/api/orders/{id}", response_model=order_response)
    async def get_order(request: Request, id: str, token: Bearer):
        return {"data": await load_order(redis, request.state.key, id)}

    @store.post("/api/orders/{id}/pay", response_model=order_response)
    async def pay(request: Request, id: str, token: Bearer):
        key = request.state.key
        async with redis.pipeline() as pipe:
            while True:
                try:
                    await pipe.watch(key)
                    order = await load_order(pipe, key, id)
                    if order["status"] == "paid":
                        raise HTTPException(409, "Order already paid")
                    order["status"] = "paid"
                    pipe.multi()
                    pipe.hset(key, f"order:{id}", json.dumps(order))
                    pipe.expire(key, TTL)
                    await pipe.execute()
                    return {"data": order}
                except WatchError:
                    continue

    @store.get("/checkout", include_in_schema=False)
    async def checkout(request: Request, variant: Annotated[int | None, Query(ge=1, le=8)] = None):
        variants = [
            ("btn-confirm-v2", "promo_code"), ("place-order", "voucher"),
            ("confirm-cart", "discount_code"), ("buy-now", "promotion"),
            ("finish-checkout", "voucher_code"), ("send-order", "discount"),
            ("final-confirm","coupon"), ("async-confirm","coupon"),
        ]
        button, coupon = ("submit-order", "coupon")
        if request.state.faults.ui_v2 or variant:
            button, coupon = variants[(variant or 1) - 1]
        return templates.TemplateResponse(request=request, name="checkout.html", context={
            "variant":variant,"button": button, "coupon": coupon, "v2": v2, "products": await products(request),
        })

    return store


stores = {False: store_api(False), True: store_api(True)}


async def dispatch(scope, receive, send):
    sbx = scope["path_params"]["sbx"]
    if not re.fullmatch(SANDBOX_PATTERN, sbx):
        return await JSONResponse({"detail": "Invalid sandbox"}, 422)(scope, receive, send)
    flags = await get_faults(sbx)
    scope.setdefault("state", {}).update(key=state_key(sbx), faults=flags)
    if flags.latency_ms and scope["path"].startswith(scope["root_path"] + "/api/"):
        await asyncio.sleep(flags.latency_ms / 1000)
    await stores[flags.contract_v2](scope, receive, send)


app.mount("/s/{sbx}", dispatch)
