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
    asyncio.run(guest_run())


async def guest_run():
    # Use a unique ASGI peer for the creation quota, then exercise the live proxy and worker.
    peer = "test-" + uuid4().hex
    transport = httpx.ASGITransport(app=app, client=(peer, 1234))
    users = []
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(app.router.lifespan_context(app))
        issuer = await stack.enter_async_context(httpx.AsyncClient(
            transport=transport, base_url="http://test/api/v1/"))
        cache = stack.enter_context(Redis.from_url(settings.redis_url))
        client = stack.enter_context(httpx.Client(
            base_url="http://nginx/api/v1/", timeout=12, trust_env=False))
        try:
            assert client.get("me").status_code == 401
            tokens = []
            for _ in range(5):
                response = await issuer.post("auth/guest")
                assert response.status_code == 200, response.text
                users.append(response.json())
                tokens.append(issuer.cookies["aitp_session"])
                cookie = response.headers["set-cookie"].lower()
                assert all(v in cookie for v in ("httponly", "samesite=lax", "path=/", "max-age=86400"))
            token = issuer.cookies["aitp_session"]
            limit = await issuer.post("auth/guest")
            assert limit.status_code == 429 and limit.headers["x-ratelimit-remaining"] == "0"
            client.cookies.set("aitp_session", token + "x")
            assert client.get("me").status_code == 401
            client.cookies.set("aitp_session", token)
            me = client.get("me").json()
            assert all(me[k] == v for k, v in users[-1].items())
            assert client.get("runs/abc").status_code == 422
            project = f"projects/{me['project_id']}"
            other = f"projects/{users[0]['project_id']}"
            assert client.get(other + "/cases").status_code == 403
            assert client.put(other + "/target/faults", json={"order_500": True}).status_code == 403
            faults = project + "/target/faults"
            assert client.put(faults, json={"order_500": True}).json()["order_500"]
            assert client.get(faults).json()["order_500"]
            assert client.post(project + "/target/reset").status_code == 204
            assert not client.get(faults).json()["order_500"]
            cases = client.get(project + "/cases?case_type=api&status=active&category=positive").json()
            assert len(cases) == 5
            cases = [case for case in cases if "smoke" in case["tags"]]
            assert len(cases) == 4
            ui = client.get(project + "/cases?case_type=ui").json()
            assert len(ui) == 6 and all(case["case_type"] == "ui" for case in ui)
            body = dict(case_ids=[c["id"] for c in cases], options=dict(heal_enabled=False, use_datasets=False))
            assert client.post(project + "/runs", json=dict(body, case_ids=[-1])).status_code == 422
            assert client.put(faults, json={"latency_ms": 100}).status_code == 200
            accepted = client.post(project + "/runs", json=body)
            assert accepted.status_code == 202
            rid = accepted.json()["run_id"]
            path = f"runs/{rid}"
            events = path + "/events"
            client.cookies.set("aitp_session", tokens[0])
            assert client.get(path).status_code == 403
            assert client.get(events).status_code == 403
            assert client.post(other + "/runs", json=body).status_code == 422
            client.cookies.set("aitp_session", token)
            with client.stream("GET", events) as response:
                data = read_events(response)
            assert data[0]["event"] == "run_started" and data[-1]["event"] == "run_finished"
            assert sum(e["event"] == "step_log" for e in data) == 7
            assert sum(e["event"] == "case_finished" for e in data) == 4
            assert all(e["data"]["run_id"] == rid for e in data)
            for kwargs in ({"headers": {"Last-Event-ID": data[3]["id"]}},
                           {"params": {"last_event_id": data[3]["id"]}}):
                assert read_events(client.get(events, **kwargs)) == data[4:]
            run = client.get(path).json()
            assert run["status"] == "passed" and run["stats"]["passed"] == 4
            assert run["env_snapshot"]["faults"]["latency_ms"] == 100
            assert client.get(project + "/runs").json()[0] == run
            async with Session() as db:
                results = list(await db.scalars(select(RunResult).filter_by(run_id=rid)))
                assert len(results) == 4 and all(r.status == "passed" for r in results)
            key = f"run:{rid}:events"
            assert 0 < cache.ttl(key) <= 7200
            cache.delete(key)
            replay = read_events(client.get(events))
            assert [e["event"] for e in replay] == ["case_finished"] * 4 + ["run_finished"]
            assert replay[-1]["data"]["stats"] == run["stats"]
            client.put(faults, json={"order_500": True, "latency_ms": 0}).raise_for_status()
            failure = client.post(project + "/runs", json=body).raise_for_status().json()
            failed = read_events(client.get(f"runs/{failure['run_id']}/events"))
            assert failed[-1]["data"]["status"] == "failed"
            assert failed[-1]["data"]["stats"]["failed"] == 2
            failed_path = f"runs/{failure['run_id']}/results"
            failures = client.get(failed_path + "?status=failed").raise_for_status().json()
            assert len(failures) == 2
            detail_path = failed_path + "/" + str(failures[-1]["id"])
            detail = client.get(detail_path).raise_for_status().json()
            assert detail["error_type"] == "http_5xx" and detail["failed_step"] == 2
            assert "Traceback" in detail["stack"] and len(detail["fingerprint"]) == 16
            assert detail["http_trace"][2]["error_type"] == "upstream_failed"
            assert detail["http_trace"][1]["req"]["headers"]["Authorization"] == "[redacted]"
            case_path = "cases/" + str(detail["case_id"])
            assert client.get(case_path).json()["steps"] == detail["steps"]
            client.cookies.set("aitp_session", tokens[0])
            for url in (failed_path, detail_path, case_path):
                assert client.get(url).status_code == 403
            client.cookies.set("aitp_session", token)
            cache.delete(f"run:{failure['run_id']}:events")
            assert client.post(project + "/target/reset").status_code == 204
            await check_dataset(client, project, cases[1]["id"], me, cache)
        finally:
            async with Session.begin() as db:
                await db.execute(delete(User).where(User.id.in_([u["user"]["id"] for u in users])))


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
