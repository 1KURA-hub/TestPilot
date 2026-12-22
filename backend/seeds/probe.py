"""Isolated local acceptance runs through the real API and queue."""

import asyncio
from collections import Counter
from contextlib import AsyncExitStack, asynccontextmanager
from time import monotonic
from uuid import uuid4

import httpx
from app.core.config import settings
from app.core.db import Session
from app.main import app
from app.models import TestCase, User
from app.schemas.platform import Guest
from sqlalchemy import delete


@asynccontextmanager
async def db_guest():
    """DB-only cloned guest project for worker/cleanup/report tests (HTTP /auth/guest is retired)."""
    from datetime import datetime, timedelta, timezone
    import secrets
    from sqlalchemy import select
    from app.core.security import clone, guest_info
    from app.models import Project
    from seeds.minimal import project_settings

    sbx = secrets.token_hex(6)
    async with Session.begin() as db:
        template = await db.scalar(select(Project).where(Project.is_template).order_by(Project.id))
        if not template:
            raise RuntimeError("Template missing, run make seed")
        user = User(
            username=f"guest_{sbx}",
            is_guest=True,
            expires_at=datetime.now(timezone.utc) + timedelta(days=1),
        )
        db.add(user)
        await db.flush()
        project = Project(
            owner_id=user.id,
            name="游客沙箱",
            sandbox_id=sbx,
            settings=project_settings(sbx),
        )
        db.add(project)
        await db.flush()
        await clone(db, template.id, project.id)
        owner = guest_info(user, project)
    try:
        yield owner
    finally:
        async with Session.begin() as db:
            await db.execute(delete(User).where(User.id == owner.user.id))


@asynccontextmanager
async def guest():
    transport = httpx.ASGITransport(app=app, client=("probe-" + uuid4().hex, 80))
    async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1/") as client:
        owner = Guest.model_validate((await client.post("auth/guest")).raise_for_status().json())
        try:
            yield client, owner
        finally:
            await client.post(f"projects/{owner.project_id}/target/reset")
            async with Session.begin() as db:
                await db.execute(delete(User).where(User.id == owner.user.id))


async def run(client, pid, ids, datasets=False):
    body = dict(case_ids=ids, options=dict(heal_enabled=False, use_datasets=datasets))
    rid = (await client.post(f"projects/{pid}/runs", json=body)).raise_for_status().json()["run_id"]
    async with asyncio.timeout(320):
        while True:
            result = (await client.get(f"runs/{rid}")).raise_for_status().json()
            if result["status"] not in ("queued", "running"):
                return result
            await asyncio.sleep(0.25)


async def checkout(pid, last=None):
    steps = [
        dict(kind="goto", url="{{env.target_base}}/checkout"),
        dict(kind="fill", locator=dict(strategy="css", value="#qty"), value="2", intent="数量"),
        dict(kind="click", locator=dict(strategy="role", value="button[name=确认下单]"), intent="下单"),
        last
        or dict(kind="expect_text", locator=dict(strategy="css", value=".result-msg"), contains="下单成功"),
    ]
    async with Session.begin() as db:
        case = TestCase(
            project_id=pid,
            case_type="ui",
            category="positive",
            priority=0,
            title="结算验证",
            steps=steps,
            status="active",
            endpoint_refs=[],
            field_refs=[],
            tags=[],
            source="manual",
            citations=[],
        )
        db.add(case)
    return case.id


async def burst(n):
    async with app.router.lifespan_context(app), AsyncExitStack() as stack:
        limit = settings.guest_runs_hourly_limit
        if limit < 1:
            raise RuntimeError("Guest runs disabled")
        jobs = []
        for offset in range(0, n, limit):
            client, owner = await stack.enter_async_context(guest())
            cid = await checkout(owner.project_id)
            jobs.extend([(client, owner.project_id, [cid])] * min(limit, n - offset))
        start = monotonic()
        results = await asyncio.gather(*(run(*job) for job in jobs))
        counts = Counter(row["status"] for row in results)
        print(dict(seconds=round(monotonic() - start, 2), status=dict(counts)))
        if counts["passed"] != n:
            raise SystemExit(1)


if __name__ == "__main__":
    import sys

    asyncio.run(burst(int(sys.argv[1])))
