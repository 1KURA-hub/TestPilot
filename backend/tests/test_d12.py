import asyncio
from datetime import UTC, datetime, timedelta
from time import time
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from redis.asyncio import Redis
from sqlalchemy import func, select

from app.core.config import settings
from app.core.db import Session
from app.core.redis import redis
from app.main import app
from app.models import LLMCall, Project, RunResult, TestRun as Run, User
from app.services import llm_gateway, rag
from seeds.probe import db_guest
from tests.test_v3 import account
from worker import cleanup
from worker.main import WorkerSettings


@pytest.fixture(autouse=True)
def loop_local_pool(monkeypatch):
    # Redis connection pools bind their lock to the first loop under contention.
    client = Redis.from_url(settings.redis_url, decode_responses=True)
    monkeypatch.setattr(redis, "connection_pool", client.connection_pool)


def limited(response):
    assert response.status_code == 429
    assert response.headers["X-RateLimit-Remaining"] == "0"
    assert 0 < int(response.headers["Retry-After"]) <= 86400
    assert response.json()["error"]["code"] == "http_429"
    assert response.json()["error"]["request_id"] == response.headers["X-Request-ID"]


def test_runs(monkeypatch):
    monkeypatch.setattr(settings, "guest_runs_hourly_limit", 1)
    asyncio.run(run_race())


async def run_race():
    """Sandbox run submission endpoint is retired (HTTP 410)."""
    async with account() as (client, root, _, _):
        assert (await client.post(root + "/runs", json={"case_ids": [1]})).status_code == 410


def test_shared_ip(monkeypatch):
    asyncio.run(ai_race(monkeypatch))


async def ai_race(monkeypatch):
    """Sandbox dataset generation HTTP endpoint is retired (HTTP 410)."""
    async with account() as (client, _, _, _):
        assert (
            await client.post("cases/1/datasets/generate", json=dict(strategies=["boundary"], use_llm=True))
        ).status_code == 410


def test_stats_and_expiry(monkeypatch, tmp_path):
    monkeypatch.setattr(cleanup, "ARTIFACTS", tmp_path)
    asyncio.run(expiry(tmp_path))


async def expiry(root):
    assert any(job.coroutine == cleanup.cleanup_guests and job.minute == 0 for job in WorkerSettings.cron_jobs)
    async with (account() as (client, _, data, _), db_guest() as expired, Session.begin() as guard):
        me = (await client.get("me")).raise_for_status().json()
        active_uid = me["user"]["id"]
        # Keep any unrelated expired rows outside this cron invocation.
        await guard.execute(select(User.id).where(User.is_guest, User.expires_at < func.now()).with_for_update())
        async with Session.begin() as db:
            user = await db.get(User, expired.user.id)
            user.expires_at = datetime.now(UTC) - timedelta(seconds=5)
            ids = list(await db.scalars(select(Run.id).filter_by(project_id=expired.project_id)))
            db.add(LLMCall(project_id=data["project_id"], user_id=active_uid, purpose="embed",
                           model="test", prompt_tokens=13, completion_tokens=2, prompt_cache_hit_tokens=0,
                           latency_ms=1, cache_hit=False, repair_retries=0))
        assert ids
        for rid in ids:
            folder = root / f"r{rid}"
            folder.mkdir()
            (folder / "screenshot.png").touch()
        keys = [f"target:{kind}:{expired.sandbox_id}" for kind in ("state", "faults")]
        for key in keys:
            await redis.hset(key, "test", "1")
        marker = uuid4().hex
        await redis.zadd("sem:ui", {marker: time()+30, marker+"old": time()-10})
        try:
            stats = (await client.get("system/stats")).raise_for_status().json()
            async with Session() as db:
                midnight = datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
                tokens = await db.scalar(select(func.sum(LLMCall.prompt_tokens + LLMCall.completion_tokens))
                                         .where(LLMCall.created_at >= midnight))
                online = await db.scalar(select(func.count(User.id)).where(User.is_guest, User.expires_at > func.now()))
            assert tokens >= 15
            assert stats == dict(queue_length=await redis.zcard("arq:queue"),
                                 ui_in_use=await redis.zcount("sem:ui", f"({time()}", "+inf"),
                                 ui_concurrency=settings.ui_concurrency, tokens_today=tokens, online_guests=online)
            assert stats["ui_in_use"] >= 1
        finally:
            await redis.zrem("sem:ui", marker, marker+"old")
        assert await cleanup.cleanup_guests({}) == 1
        assert not await redis.exists(*keys)
        assert not list(root.iterdir())
        async with Session() as db:
            assert await db.get(User, active_uid)
            assert not await db.get(User, expired.user.id)
            assert not await db.get(Project, expired.project_id)
            assert not await db.scalar(select(RunResult.id).where(RunResult.run_id.in_(ids)))
        client.cookies.clear()
        assert (await client.get("system/stats")).status_code == 401
