from concurrent.futures import ThreadPoolExecutor
from time import monotonic
from uuid import uuid4

import httpx
import pytest
from redis import Redis

from app.core.config import settings


@pytest.fixture
def client():
    with httpx.Client(base_url=settings.internal_target_base, trust_env=False) as client:
        yield client


@pytest.fixture
def sandboxes(client):
    ids = [uuid4().hex[:12] for _ in range(2)]
    yield ids
    for sbx in ids:
        assert client.post(f"/internal/s/{sbx}/reset").status_code == 204


@pytest.fixture
def sbx(sandboxes):
    return sandboxes[0]


def auth(client, sbx):
    response = client.post(f"/s/{sbx}/api/auth/token", json={"username": "demo", "password": "demo123"})
    assert response.status_code == 200
    return {"Authorization": "Bearer " + response.json()["token"]}


def create(client, sbx, headers, **overrides):
    order = {"sku_id": 1, "quantity": 1, **overrides}
    return client.post(f"/s/{sbx}/api/orders", headers=headers, json=order)


def switch(client, sbx, **flags):
    path = f"/internal/s/{sbx}/faults"
    response = client.put(path, json=flags)
    assert response.status_code == 200
    assert response.json().items() >= flags.items()
    assert client.get(path).json() == response.json()


def test_checkout_flow(client, sbx):
    base = f"/s/{sbx}/api"
    assert client.post(base + "/auth/token", json=dict(username="demo", password="bad")).status_code == 401
    assert create(client, sbx, {}).status_code == 401
    headers = auth(client, sbx)
    product = client.get(base + "/products").json()[0]
    assert product["sku_id"] == 1 and product["price"] == 100
    validate = base + "/coupons/validate"
    coupon = dict(coupon_code="SAVE10", amount=100)
    assert client.post(validate, json=coupon).json() == {"valid": True, "discount": 10, "payable": 90}
    assert client.post(validate, json=dict(coupon, amount=99.99)).status_code == 400
    assert client.post(validate, json=dict(coupon, coupon_code="SAVE10,SAVE10")).status_code == 400
    assert create(client, sbx, headers, coupon_code=["SAVE10", "SAVE10"]).status_code == 422
    assert create(client, sbx, headers, sku_id=2, coupon_code="SAVE10").status_code == 400
    assert create(client, sbx, headers, sku_id=12345).status_code == 404
    result = create(client, sbx, headers, coupon_code="SAVE10")
    assert result.status_code == 201
    data = result.json()["data"]
    assert data["status"] == "pending" and data["total_amount"] == 90
    assert client.get(base + "/products").json()[0]["stock"] == product["stock"] - 1
    order = base + "/orders/" + data["order_id"]
    assert client.get(order, headers=headers).json() == result.json()
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda _: client.post(order + "/pay", headers=headers), range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    assert client.post(order + "/pay", headers=headers).status_code == 409
    assert client.get(order, headers=headers).json()["data"]["status"] == "paid"


def test_order_limits_and_boundary_bug(client, sbx):
    headers = auth(client, sbx)
    for bad in (0, -1, 100, 1.5, "abc", None, True):
        assert create(client, sbx, headers, quantity=bad).status_code == 422
    assert create(client, sbx, headers, sku_id=3, quantity=51).status_code == 400
    assert create(client, sbx, headers, sku_id=3, quantity=50).status_code == 201
    assert create(client, sbx, headers, quantity=99).status_code == 201
    switch(client, sbx, boundary_bug=True)
    assert create(client, sbx, headers, quantity=99).status_code == 422
    assert create(client, sbx, headers, quantity=98).status_code == 201


def test_fault_isolation_and_reset(client, sandboxes):
    a, b = sandboxes
    first, second = auth(client, a), auth(client, b)
    order = create(client, a, first).json()["data"]["order_id"]
    assert create(client, b, first).status_code == 401
    assert client.get(f"/s/{b}/api/orders/{order}", headers=second).status_code == 404
    switch(client, a, order_500=True)
    failed = create(client, a, first)
    assert failed.status_code == 500
    stack = failed.json()["stack"]
    assert "Traceback (most recent call last)" in stack and "in order_total" in stack
    assert "RuntimeError" in stack
    assert create(client, b, second).status_code == 201
    assert not client.get(f"/internal/s/{b}/faults").json()["order_500"]
    with Redis.from_url(settings.redis_url) as conn:
        for key in (f"target:faults:{a}", f"target:state:{a}"):
            assert conn.type(key) == b"hash"
            assert 0 < conn.ttl(key) <= 86400
    assert client.post(f"/internal/s/{a}/reset").status_code == 204
    assert create(client, a, first).status_code == 401
    assert not any(client.get(f"/internal/s/{a}/faults").json().values())
    fresh = auth(client, a)
    assert client.get(f"/s/{a}/api/orders/{order}", headers=fresh).status_code == 404
    assert create(client, a, fresh).status_code == 201
    assert create(client, b, second).status_code == 201


def test_latency(client, sbx):
    switch(client, sbx, latency_ms=200)
    before = monotonic()
    response = client.get(f"/s/{sbx}/api/products")
    assert response.status_code == 200
    assert monotonic() - before >= 0.2


def test_contract_versions(client, sandboxes):
    a, b = sandboxes
    path = f"/s/{a}/openapi.json"
    headers = auth(client, a)
    v1 = client.get(path).json()
    assert v1["info"]["version"] == "1.0"
    assert set(v1["paths"]) == {"/api/auth/token", "/api/products", "/api/coupons/validate",
                                "/api/orders", "/api/orders/{id}", "/api/orders/{id}/pay"}
    assert "currency" not in v1["components"]["schemas"]["OrderInput"]["properties"]
    assert "total_amount" in v1["components"]["schemas"]["OrderData"]["required"]
    switch(client, a, contract_v2=True)
    v2 = client.get(path).json()
    assert v2["info"]["version"] == "2.0"
    assert "currency" in v2["components"]["schemas"]["OrderInputV2"]["required"]
    assert "totalAmount" in v2["components"]["schemas"]["OrderDataV2"]["required"]
    assert "total_amount" not in v2["components"]["schemas"]["OrderDataV2"]["properties"]
    assert create(client, a, headers).status_code == 422
    response = create(client, a, headers, currency="CNY")
    assert response.status_code == 201
    data = response.json()["data"]
    assert data["totalAmount"] == 100 and "total_amount" not in data
    url = f"/s/{a}/api/orders/{data['order_id']}"
    assert client.get(url, headers=headers).json()["data"] == data
    assert client.post(url + "/pay", headers=headers).json()["data"]["totalAmount"] == 100
    assert client.get(f"/s/{b}/openapi.json").json() == v1
    switch(client, a, contract_v2=False)
    assert client.get(path).json() == v1
    assert client.get(url, headers=headers).json()["data"]["total_amount"] == 100


def test_ui_switch_and_variants(client, sbx):
    path = f"/s/{sbx}/checkout"
    v1 = client.get(path).text
    assert 'id="submit-order"' in v1 and 'name="coupon"' in v1
    switch(client, sbx, ui_v2=True, contract_v2=True)
    v2 = client.get(path).text
    assert 'id="btn-confirm-v2"' in v2 and 'name="promo_code"' in v2
    assert 'id="submit-order"' not in v2 and 'name="coupon"' not in v2
    assert 'body.currency = "CNY"' in v2
    pages = [client.get(path, params={"variant": i}) for i in range(1, 7)]
    assert all(page.status_code == 200 for page in pages)
    assert len({page.text for page in pages}) == 6
    panel = client.get(path + "?variant=7")
    delayed = client.get(path + "?variant=8")
    assert panel.status_code == delayed.status_code == 200
    assert 'aria-label="当前订单"' in panel.text and 'aria-label="历史订单"' in panel.text
    assert 'button.hidden = true' in delayed.text
    assert client.get(path + "?variant=9").status_code == 422
