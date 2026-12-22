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
    """DSL heal apply/reject/heals HTTP endpoints are retired (HTTP 410)."""
    from tests.test_v3 import account

    async with account() as (client, _, _, _):
        assert (await client.get("runs/1/heals")).status_code == 410
        assert (await client.post("heals/1/apply")).status_code == 410
        assert (await client.post("heals/1/reject")).status_code == 410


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
        from tests.test_v3 import account

        async with account() as (client, _, data, _):
            me = (await client.get("me")).raise_for_status().json()
            project = SimpleNamespace(id=data["project_id"], owner_id=me["user"]["id"])
            result = SimpleNamespace(artifacts={}, run_id=42)
            action = dict(kind="click", intent="提交", locator=dict(strategy="css", value="#old"))
            for index, confidence, css in [(0, .59, "#new"), (1, .98, "#new"), (0, .95, "#other")]:
                choice = heal.Choice(candidate_index=index, confidence=confidence, reasoning="test",
                                     locator=dict(strategy="css", value=css))
                monkeypatch.setattr(heal.llm_gateway, "chat", AsyncMock(return_value=(choice, None)))
                assert await heal.propose(project, "<button id=new>提交</button>", action, result, 1) is None
                assert heal.llm_gateway.chat.await_args.args[0].run_id == result.run_id
    asyncio.run(check())
