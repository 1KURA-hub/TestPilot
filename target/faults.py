import os
from typing import Annotated

from fastapi import APIRouter, Path
from pydantic import BaseModel, ConfigDict, Field
from redis.asyncio import Redis

redis = Redis.from_url(os.environ.get("REDIS_URL", "redis://redis:6379/0"), decode_responses=True)
TTL = 24 * 60 * 60
SANDBOX_PATTERN = r"^[A-Za-z0-9_-]{1,12}$"
Sandbox = Annotated[str, Path(pattern=SANDBOX_PATTERN)]
internal = APIRouter(prefix="/internal/s/{sbx}", include_in_schema=False)


class Faults(BaseModel):
    model_config = ConfigDict(extra="forbid")
    order_500: bool = False
    boundary_bug: bool = False
    latency_ms: int = Field(default=0, ge=0)
    contract_v2: bool = False
    ui_v2: bool = False


def state_key(sbx: str) -> str:
    return f"target:state:{sbx}"


def faults_key(sbx: str) -> str:
    return f"target:faults:{sbx}"


@internal.get("/faults")
async def get_faults(sbx: Sandbox) -> Faults:
    return Faults.model_validate(await redis.hgetall(faults_key(sbx)))


@internal.put("/faults")
async def set_faults(sbx: Sandbox, body: Faults) -> Faults:
    key = faults_key(sbx)
    updates = {k: int(v) for k, v in body.model_dump(exclude_unset=True).items()}
    async with redis.pipeline() as pipe:
        if updates:
            pipe.hset(key, mapping=updates)
            pipe.expire(key, TTL)
        pipe.hgetall(key)
        result = await pipe.execute()
    return Faults.model_validate(result[-1])


@internal.post("/reset", status_code=204)
async def reset(sbx: Sandbox):
    await redis.delete(state_key(sbx), faults_key(sbx))
