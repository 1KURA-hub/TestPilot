import asyncio
import logging
from typing import Literal

import httpx
from fastapi import APIRouter, Response
from pydantic import BaseModel
from sqlalchemy import text

from app.core.config import settings
from app.core.db import Session
from app.core.redis import redis

router = APIRouter(tags=["system"])
Status = Literal["ok", "error"]


class Health(BaseModel):
    db: Status
    redis: Status
    worker: Status
    target: Status


async def database_ready():
    async with Session() as session:
        return await session.scalar(text("SELECT 1")) == 1


async def target_ready():
    async with httpx.AsyncClient(base_url=settings.internal_target_base, trust_env=False) as client:
        response = await client.get("/health")
        return response.status_code == 200 and response.json()["status"] == "ok"


async def worker_ready():
    return await redis.ttl(settings.worker_health_key) >= 0


async def probe(check) -> Status:
    try:
        async with asyncio.timeout(2):
            if await check():
                return "ok"
    except Exception:
        logging.warning("Health probe failed for %s", check.__name__, exc_info=True)
    return "error"


@router.get("/system/health", responses={503: {"model": Health}})
async def health(response: Response) -> Health:
    checks = dict(db=database_ready, redis=redis.ping, worker=worker_ready, target=target_ready)
    states = await asyncio.gather(*(probe(check) for check in checks.values()))
    if "error" in states:
        response.status_code = 503
    return Health(**dict(zip(checks, states)))
