import asyncio
from unittest.mock import AsyncMock
from datetime import datetime, timezone, timedelta

import pytest
from sqlalchemy import select
from app.core.db import Session
from app.core.redis import redis
from app.engine import runner
from app.main import app
from app.models import Dataset, Environment, Flakiness, TestCase as Case, TestRun as Run
from seeds.probe import db_guest
from tests.test_v3 import account


async def queued(owner, datasets=False):
    async with Session.begin() as db:
        pid = owner.project_id
        env = await db.scalar(select(Environment.id).filter_by(project_id=pid))
        cid = await db.scalar(
            select(Case.id).filter_by(project_id=pid, status="active", case_type="api")
        )
        row = Run(
            project_id=pid,
            trigger="manual",
            environment_id=env,
            case_ids=[cid],
            status="queued",
            options=dict(heal_enabled=True, use_datasets=datasets),
            env_snapshot=dict(spec_version="1.0", faults={}),
        )
        db.add(row)
    return row


def test_worker_cancel_terminates_stream(monkeypatch):
    async def check():
        async with app.router.lifespan_context(app), db_guest() as owner:
            job = await queued(owner)
            started = asyncio.Event()

            async def block(*args):
                started.set()
                await asyncio.Event().wait()

            monkeypatch.setattr(runner, "execute_case", block)
            task = asyncio.create_task(runner.execute_run({}, job.id))
            await asyncio.wait_for(started.wait(), 5)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            async with Session() as db:
                item = await db.get(Run, job.id)
                assert item.status == "error" and item.finished_at
            key = f"run:{job.id}:events"
            assert (await redis.xrevrange(key, count=1))[0][1]["event"] == "run_finished"
            assert 0 < await redis.ttl(key) <= 7200

    asyncio.run(check())


def test_quarantine_precedes_heal(monkeypatch):
    async def check():
        async with app.router.lifespan_context(app), db_guest() as owner:
            job = await queued(owner)
            cid = job.case_ids[0]
            async with Session.begin() as db:
                db.add(
                    Flakiness(
                        project_id=owner.project_id,
                        test_key=f"case:{cid}:env:{job.environment_id}:row:None",
                        title="isolated",
                        source="manual",
                        quarantined=True,
                    )
                )
            real = runner.execute_case
            observed = []

            async def inspect(*args):
                observed.append((args[5]["info"]["version"], args[6]))
                return await real(*args)

            monkeypatch.setattr(runner, "execute_case", inspect)
            await runner.execute_run({}, job.id)
            assert observed == [("1.0", None)]

    asyncio.run(check())


def test_empty_dataset_rejected_and_legacy_fails_closed():
    async def check():
        async with account() as (client, _, _, _), db_guest() as owner:
            job = await queued(owner, True)
            async with Session.begin() as db:
                item = Dataset(case_id=job.case_ids[0], name="empty", rows=[], strategy={})
                db.add(item)
            assert (await client.put(f"datasets/{item.id}", json={"rows": []})).status_code == 410
            await runner.execute_run({}, job.id)
            async with Session() as db:
                assert (await db.get(Run, job.id)).status == "error"

    asyncio.run(check())


def test_external_snapshot_does_not_call_target(monkeypatch):
    from types import SimpleNamespace
    from app.api.v1 import guest as api

    proxy = AsyncMock()
    monkeypatch.setattr(api, "proxy", proxy)
    result = asyncio.run(
        api.snapshot(
            SimpleNamespace(settings={"internal_target_base": "http://target"}),
            SimpleNamespace(base_url="https://example.com", name="preview"),
        )
    )
    proxy.assert_not_awaited()
    assert result == dict(environment="preview", faults={}, spec_version="external")


def test_stale_worker_cleanup():
    async def check():
        async with app.router.lifespan_context(app), db_guest() as owner:
            dead = await queued(owner)
            fresh = await queued(owner)
            now = datetime.now(timezone.utc)
            async with Session.begin() as db:
                for row, start in [(dead, now - timedelta(minutes=10)), (fresh, now)]:
                    obj = await db.get(Run, row.id)
                    obj.status = "running"
                    obj.started_at = start
            await runner.reap_interrupted({})
            async with Session() as db:
                assert (await db.get(Run, dead.id)).status == "error"
                assert (await db.get(Run, fresh.id)).status == "running"

    asyncio.run(check())


def test_bounded_external_response(monkeypatch):
    import httpx
    from app.core import environments

    monkeypatch.setattr(environments, "checked_url", AsyncMock(return_value="192.0.2.1"))

    async def run():
        async def serve(request):
            assert request.headers["host"] == "example.org"
            assert request.headers["accept-encoding"] == "identity"
            return httpx.Response(200, content=b"x" * (8 * 1024**2 + 1))

        async with httpx.AsyncClient(transport=httpx.MockTransport(serve)) as client:
            with pytest.raises(httpx.DecodingError):
                await environments.pinned(client, "GET", "https://example.org/")

    asyncio.run(run())
