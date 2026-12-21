import asyncio
import json
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from jsonschema import Draft202012Validator

from app.core.config import settings
from app.main import app
from app.schemas.dsl import CaseDSL


def local_get(path: str):
    async def request():
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/"
            ) as client:
                return await client.get(path, headers={"X-Request-ID": "test-42"})

    return asyncio.run(request())


@pytest.mark.parametrize("origin", ["http://127.0.0.1:8000", "http://nginx"])
def test_live_health(origin):
    response = httpx.get(origin + "/api/v1/system/health", trust_env=False)
    assert response.status_code == 200
    assert response.headers["X-Request-ID"]
    assert response.json() == dict(db="ok", redis="ok", worker="ok", target="ok")


def test_target_proxy():
    sbx = uuid4().hex[:12]
    with httpx.Client(base_url="http://nginx/target", trust_env=False) as client:
        spec = client.get(f"/s/{sbx}/openapi.json")
        assert spec.status_code == 200
        assert spec.json()["info"]["version"] == "1.0"
        assert client.get(f"/internal/s/{sbx}/faults").status_code == 404


def test_missing_heartbeat(monkeypatch):
    monkeypatch.setattr(settings, "worker_health_key", f"arq:missing:{uuid4()}")
    response = local_get("/system/health")
    assert response.status_code == 503
    assert response.json() == dict(db="ok", redis="ok", worker="error", target="ok")


@pytest.mark.parametrize("path, status", [
    ("/cases/1/revisions", 401), ("/runs/4/results", 401), ("/runs/7/heals", 401),
    ("/runs/1/events", 401), ("/runs/abc", 401), ("/missing", 404),
    (f"/public/reports/{uuid4()}.md", 404),
])
def test_errors_and_request_id(path, status):
    response = local_get(path)
    assert response.status_code == status
    assert response.headers["X-Request-ID"] == "test-42"
    assert set(response.json()) == {"error"}
    error = response.json()["error"]
    assert set(error) == {"code", "message", "request_id"}
    assert error["request_id"] == "test-42"


def test_contract_files():
    directory = Path("/contract")
    assert json.loads((directory / "openapi.json").read_text()) == app.openapi()
    schema = json.loads((directory / "dsl.schema.json").read_text())
    Draft202012Validator.check_schema(schema)
    assert schema == {"$schema": "https://json-schema.org/draft/2020-12/schema",
                      **CaseDSL.model_json_schema(by_alias=True)}


def test_restricted_dsl():
    validator = Draft202012Validator(CaseDSL.model_json_schema())
    http = {
        "id": "create", "kind": "http", "name": "创建订单",
        "request": {"method": "POST", "path": "/api/orders",
                    "headers": {"Authorization": "Bearer {{token}}"},
                    "json": {"quantity": "{{data.quantity}}"}},
        "extract": [{"var": "order_id", "from": "body", "expr": "$.data.order_id"}],
        "assert": [
            {"type": "status", "eq": "{{expect.status|201}}"},
            {"type": "jsonpath", "expr": "$.data.total_amount", "op": "gt", "value": 0},
            {"type": "schema", "ref": "#/components/schemas/OrderResp"},
            {"type": "latency_ms", "op": "lt", "value": 3000},
        ],
    }
    locator = {"strategy": "css", "value": "#submit-order"}
    click = {"kind": "click", "locator": locator, "intent": "确认下单"}
    ui = [
        {"kind": "goto", "url": "{{env.target_base}}/checkout"},
        {"kind": "fill", "locator": locator, "value": "SAVE10", "intent": "优惠券"},
        click, {"kind": "expect_text", "locator": locator, "contains": "下单成功"},
        {"kind": "expect_visible", "locator": locator},
    ]
    validator.validate({"case_type": "api", "steps": [http]})
    validator.validate({"case_type": "ui", "steps": ui})
    for step in (http, {"kind": "click", "locator": locator}, dict(click, intent=" "),
                 dict(click, script="x"), {"kind": "script"}):
        assert not validator.is_valid({"case_type": "ui", "steps": [step]})
    assert not validator.is_valid({"case_type": "api", "steps": ui})
