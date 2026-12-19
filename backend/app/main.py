from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.v1 import contracts, guest, system
from app.core.db import engine
from app.core.errors import install_errors
from app.core.redis import redis


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        await redis.aclose()
        await engine.dispose()


app = FastAPI(title="AITP", version="1.0", lifespan=lifespan)
install_errors(app)
app.include_router(system.router, prefix="/api/v1")
app.include_router(guest.router, prefix="/api/v1")
app.include_router(contracts.router, prefix="/api/v1")
