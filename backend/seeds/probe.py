"""Isolated local acceptance runs through the real API and queue."""

import asyncio
from collections import Counter
from contextlib import asynccontextmanager
from time import monotonic
from uuid import uuid4

import httpx
from app.core.db import Session
from app.main import app
from app.models import TestCase, User
from app.schemas.platform import Guest
from sqlalchemy import delete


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
    async with app.router.lifespan_context(app), guest() as (client, owner):
        cid = await checkout(owner.project_id)
        start = monotonic()
        results = await asyncio.gather(*(run(client, owner.project_id, [cid]) for _ in range(n)))
        counts = Counter(row["status"] for row in results)
        print(dict(seconds=round(monotonic() - start, 2), status=dict(counts)))
        if counts["passed"] != n:
            raise SystemExit(1)


if __name__ == "__main__":
    import sys

    asyncio.run(burst(int(sys.argv[1])))
