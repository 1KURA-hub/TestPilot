import asyncio
from contextlib import AsyncExitStack
import json
from uuid import uuid4

import httpx
from redis import Redis
from sqlalchemy import delete, select

from app.core.config import settings
from app.core.db import Session
from app.main import app
from app.models import ApiSpec, Dataset, RunResult, TestCase as CaseModel, User


def read_events(response):
    assert response.status_code == 200
    assert response.headers["x-accel-buffering"] == "no"
    assert response.headers["cache-control"] == "no-cache"
    events = []
    entry = {}
    for line in response.iter_lines():
        if line:
            key, value = line.split(": ", 1)
            entry[key] = value
        elif entry:
            entry["data"] = json.loads(entry["data"])
            events.append(entry)
            entry = {}
    return events


def test_guest_run_and_resume():
    asyncio.run(guest_sandbox_retired())


async def guest_sandbox_retired():
    """POST /auth/guest and DSL sandbox endpoints are permanently retired (HTTP 410)."""
    transport = httpx.ASGITransport(app=app, client=("test-" + uuid4().hex, 1234))
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=transport, base_url="http://test/api/v1/"
    ) as issuer:
        assert (await issuer.get("me")).status_code == 401
        response = await issuer.post("auth/guest", cookies={"aitp_session": "stale"})
        assert response.status_code == 410, response.text
        assert "max-age=0" in response.headers.get("set-cookie", "").lower()


def test_target_prefix_and_sandbox_restrictions():
    from types import SimpleNamespace

    import pytest

    from app.engine.runner import parse_steps, resolve_url
    from seeds.minimal import project_settings, step

    project = SimpleNamespace(sandbox_id="abc", settings=project_settings("abc"))
    sample = step("products", "products")
    sample["request"]["path"] = "{{env.target_base}}/api/products"
    case = SimpleNamespace(case_type="api", steps=[sample])
    path = parse_steps(case)[0].request.path
    assert resolve_url(project, path) == settings.internal_target_base.rstrip("/") + "/s/abc/api/products"
    for invalid in ("/api/../../internal", "//elsewhere", "https://example.org/", "/api/%2e%2e"):
        with pytest.raises(ValueError):
            resolve_url(project, invalid)
    project.settings["allowed_hosts"] = []
    with pytest.raises(ValueError):
        resolve_url(project, path)


async def check_dataset(client, project, cid, me, cache):
    spec = client.get(f"http://nginx/target/s/{me['sandbox_id']}/openapi.json").raise_for_status().json()
    async with Session.begin() as db:
        item = await db.get(CaseModel, cid)
        steps = json.loads(json.dumps(item.steps))
        steps[1]["request"]["json"]["quantity"] = "{{data.quantity}}"
        steps[1]["assert"] = [
            {"type": "status", "eq": "{{expect.status|201}}"},
            {"type": "jsonpath", "op": "eq", "expr": "$.data.total_amount", "value": "{{data.total}}"},
            {"type": "schema", "ref": "#/components/schemas/OrderResp"},
            {"type": "latency_ms", "op": "lt", "value": 5000},
        ]
        item.steps = steps
        db.add(ApiSpec(project_id=item.project_id, version="1.0", source="target_live",
                       raw=spec, fields_flat=[], content_hash="a"*64))
        db.add(Dataset(case_id=cid, name="quantity", strategy={}, rows=[
            {"name": f"qty_{n}", "category": "boundary", "values": {"quantity": n, "total": n*100},
             "expect": {"status": 201}} for n in (1, 99)
        ]))
    run_id = client.post(project + "/runs", json={
        "case_ids": [cid], "options": dict(heal_enabled=False, use_datasets=True)
    }).raise_for_status().json()["run_id"]
    path = f"runs/{run_id}"
    events = read_events(client.get(path + "/events"))
    assert events[-1]["data"]["stats"]["passed"] == 2, events
    assert [e["data"]["data_row"] for e in events if e["event"] == "case_finished"] == ["qty_1", "qty_99"]
    results = client.get(path + "/results?status=passed").json()
    assert [r["data_row"] for r in results] == ["qty_1", "qty_99"]
    assert client.get(path + "/results?status=failed").json() == []
    cache.delete(f"run:{run_id}:events")
    client.post(project + "/target/reset").raise_for_status()
