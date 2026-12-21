import asyncio

import httpx
from sqlalchemy import select

from app.core.db import Session
from app.core.redis import redis
from app.engine.dom_pruner import prune, rank
from app.main import app
from app.models import ApiSpec, CaseRevision, RunResult, TestCase as Case
from app.services.heal import drift
from seeds.minimal import login, step
from seeds.probe import guest, run


def test_dom():
    html = ("<script>" + "x" * 50000 + "</script><svg><a>bad</a></svg>"
            "<style>bad</style><div hidden><button>bad</button></div>"
            "<div style='display: none'><input></div><input type=hidden>"
            "<button id='btn-confirm-v2'>确认下单</button>" + "<button>其他</button>" * 100)
    nodes, stats = prune(html)
    assert len(nodes) == 80 and nodes[0]["text"] == "确认下单"
    assert all(n["tag"] == "button" and "bad" not in n["text"] for n in nodes)
    assert len({n["unique_css"] for n in nodes}) == 80
    assert stats["tokens_after"] < stats["tokens_before"] / 4
    top = rank(nodes, {"value": "#submit-order"}, "确认下单")
    assert len(top) == 10 and any(n["unique_css"] == "#btn-confirm-v2" for n in top)


def test_no_false_drift():
    for current in ({"totalAmount": True}, {"totalAmount": 2}, {"amount": 1},
                    {"totalAmount": 1, "TotalAmount": 1}, {"other": {"totalAmount": 1}}):
        assert drift({"total_amount": 1}, current, "$.total_amount", 1, 0, [], "GET /") is None


def test_drift_and_decisions():
    asyncio.run(integration())


async def integration():
    async with app.router.lifespan_context(app), guest() as (client, owner), guest() as (other, _):
        pid = owner.project_id
        root = f"projects/{pid}"
        base = owner.settings.internal_target_base
        async with httpx.AsyncClient(base_url=base, trust_env=False) as target:
            token = (await target.post("api/auth/token", json=login["request"]["json"])).json()["token"]
            order = await target.post("api/orders", headers={"Authorization": "Bearer " + token},
                                      json=dict(quantity=1, sku_id=1))
            oid = order.raise_for_status().json()["data"]["order_id"]
        check = step("query", "orders/{{data.id|" + oid + "}}", protected=True)
        check["assert"].append(dict(type="jsonpath", expr="$.data.total_amount", op="eq", value=100))
        async with Session.begin() as db:
            case = Case(project_id=pid, title="查询金额", case_type="api", category="positive",
                        priority=0, status="active", steps=[login, check], endpoint_refs=[], field_refs=[],
                        tags=[], source="manual", citations=[])
            db.add(case)
        assert (await run(client, pid, [case.id]))["status"] == "passed"
        (await client.put(root + "/target/faults", json={"contract_v2": True})).raise_for_status()

        async def execute(status):
            body = dict(case_ids=[case.id], options=dict(heal_enabled=True, use_datasets=False))
            rid = (await client.post(root + "/runs", json=body)).raise_for_status().json()["run_id"]
            async with asyncio.timeout(30):
                while True:
                    summary = (await client.get(f"runs/{rid}")).raise_for_status().json()
                    if summary["status"] not in ("running", "queued"):
                        break
                    await asyncio.sleep(.2)
            async with Session() as db:
                result = await db.scalar(select(RunResult).filter_by(run_id=rid))
                assert result and result.status == status, (summary, result and result.error_message)
                if status == "failed":
                    assert "code_bug" in result.error_message
            assert summary["stats"][status] == 1
            path = f"runs/{rid}/heals"
            assert (await other.get(path)).status_code == 403
            record, = (await client.get(path)).raise_for_status().json()
            assert record["verify_status"] == ("passed" if status == "healed" else "failed")
            assert record["after"]["expr"] == "$.data.totalAmount" and record["step_index"] == 2
            events = [v["event"] for _, v in await redis.xrange(f"run:{rid}:events")]
            assert events.index("heal_attempt") < events.index("heal_result") < events.index("case_finished")
            return f"heals/{record['id']}"

        good = await execute("healed")
        async with Session.begin() as db:
            spec = await db.scalar(select(ApiSpec).filter_by(project_id=pid).order_by(ApiSpec.id.desc()))
            spec.fields_flat = [f for f in spec.fields_flat if f["path"] != "$.data.totalAmount"]
        bad = await execute("failed")
        assert (await client.post(bad + "/apply")).status_code == 409
        assert (await other.post(bad + "/reject")).status_code == 403
        rejected = (await client.post(bad + "/reject")).raise_for_status().json()
        assert rejected["decision"] == "rejected" and rejected["decided_at"]
        assert (await other.post(good + "/apply")).status_code == 403
        applied = (await client.post(good + "/apply")).raise_for_status().json()
        assert applied["decision"] == "applied" and applied["decided_at"]
        assert (await client.post(good + "/apply")).status_code == 409
        async with Session() as db:
            updated = await db.get(Case, case.id)
            assert updated.version == case.version + 1
            assert updated.steps[1]["assert"][1]["expr"] == "$.data.totalAmount"
            rev = await db.scalar(select(CaseRevision).filter_by(case_id=case.id))
            assert rev.change_source == "heal" and rev.steps == case.steps
            assert rev.diff == [{"op": "replace", "path": "/1/assert/1/expr", "value": "$.data.totalAmount"}]
        assert (await run(client, pid, [case.id]))["status"] == "passed"


def test_value_mismatch_does_not_heal(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.engine import runner_api
    from seeds.minimal import project_settings

    history = AsyncMock()
    monkeypatch.setattr(runner_api.heal, "previous_body", history)
    monkeypatch.setattr(runner_api, "emit", AsyncMock())
    request = step("test", "products")
    request["assert"].append(dict(type="jsonpath", expr="$.total_amount", op="eq", value=10))
    case = SimpleNamespace(id=1, version=1, steps=[request])
    project = SimpleNamespace(settings=project_settings("abc"), sandbox_id="abc")
    client = AsyncMock()
    client.request.return_value = httpx.Response(200, json={"total_amount": 9, "totalAmount": 10})
    records = []
    result = asyncio.run(runner_api.execute_case(client, project, 1, case, records=records))
    assert result.status == "failed" and result.error_type == "assertion" and not records
    history.assert_not_awaited()
    client.request.assert_awaited_once()


def test_confidence_and_selection(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from app.services import heal

    async def check():
        async with app.router.lifespan_context(app), guest() as (_, owner):
            project = SimpleNamespace(id=owner.project_id, owner_id=owner.user.id)
            result = SimpleNamespace(artifacts={}, run_id=42)
            action = dict(kind="click", intent="提交", locator=dict(strategy="css", value="#old"))
            for index, confidence, css in [(0, .59, "#new"), (1, .98, "#new"), (0, .95, "#other")]:
                choice = heal.Choice(candidate_index=index, confidence=confidence, reasoning="test",
                                     locator=dict(strategy="css", value=css))
                monkeypatch.setattr(heal.llm_gateway, "chat", AsyncMock(return_value=(choice, None)))
                assert await heal.propose(project, "<button id=new>提交</button>", action, result, 1) is None
                assert heal.llm_gateway.chat.await_args.args[0].run_id == result.run_id
    asyncio.run(check())
