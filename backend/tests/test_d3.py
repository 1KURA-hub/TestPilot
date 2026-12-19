import asyncio
import re
from types import SimpleNamespace
from uuid import UUID

import httpx
import pytest

from app.engine.assertions import PathMissing, SpecMissing, check_assertion, jsonpath, validate_schema
from app.engine.runner_api import execute_case, response_trace
from app.engine.variables import MissingVariable, Variables
from app.schemas.dsl import HttpStep
from seeds.minimal import project_settings, step


def test_variables():
    v = Variables({"values": {"n": 3, "empty": None}, "expect": {"status": 202}}, {"target_base": "/s/a"})
    assert v.render(["{{data.n}}", "{{expect.status|201}}", "{{env.target_base}}/api"]) == [3, 202, "/s/a/api"]
    assert v.render("{{data.empty|42}}") is None
    v.extracted.update({"data.n": 5, "$uuid": "override"})
    assert v.render("{{data.n}}:{{$uuid}}") == "5:override"
    assert v.render("{{expect.other|201}}") == 201
    v.extracted.clear()
    assert UUID(v.render("{{$uuid}}")).version == 4
    assert isinstance(v.render("{{$timestamp}}"), int)
    assert 1 <= v.render("{{$randint(1, 3)}}") <= 3
    assert re.fullmatch("1[3-9][0-9]{9}", v.render("{{$faker.phone}}"))
    with pytest.raises(MissingVariable):
        v.render("{{$other()}}")


REF = "#/components/schemas/Response"
SPEC = {"components": {"schemas": {
    "Response": {"type": "object", "required": ["n"], "properties": {"n": {"$ref": "#/components/schemas/N"}}},
    "N": {"type": "integer"},
}}}


@pytest.mark.parametrize("rule,ok", [
    (dict(type="status", eq="{{expect.status|201}}"), True),
    (dict(type="status", eq=200), False),
    (dict(type="schema", ref=REF), True),
    (dict(type="schema", ref="#/components/schemas/N"), False),
    *[(dict(type="jsonpath", op=op, expr="$.n", value=value), success)
      for op, value, success in [("eq", 2, True), ("ne", 3, True), ("gt", 1, True), ("gte", 2, True),
                                 ("lt", 3, True), ("lte", 2, True), ("gt", 2, False)]],
    (dict(type="jsonpath", op="contains", expr="$.items", value="a"), True),
    *[(dict(type="latency_ms", op=op, value=50), success)
      for op, success in [("lt", False), ("lte", True), ("gt", False), ("gte", True)]],
])
def test_assertions(rule, ok):
    raw = step("test", "products")
    raw["assert"] = [rule]
    check = HttpStep.model_validate(raw).assertions[0]
    args = (check, httpx.Response(201, json={"n": 2, "items": ["a"]}), 50, Variables({}, {}), SPEC)
    if ok:
        check_assertion(*args)
    else:
        with pytest.raises(ValueError):
            check_assertion(*args)


def test_paths_and_spec_errors():
    assert jsonpath({"a": [{"x": 5}]}, "$.a[0]['x']") == 5
    with pytest.raises(PathMissing):
        jsonpath({}, "$.missing")
    with pytest.raises(SpecMissing):
        validate_schema(None, REF, {})
    with pytest.raises(SpecMissing):
        validate_schema(SPEC, "#/components/schemas/Missing", {})


def test_utf8_trace_bound():
    trace, _ = response_trace(httpx.Response(200, text="测" * 9000))
    assert trace["truncated"] and len(trace["body"].encode()) == 8190
    exact, _ = response_trace(httpx.Response(200, text="x" * 8192))
    assert len(exact["body"]) == 8192 and not exact["truncated"]


@pytest.mark.parametrize("host", ["http://127.0.0.1:8000", "http://169.254.169.254"])
def test_blocked_before_network(host, monkeypatch):
    async def noop(*args, **kwargs):
        pass

    monkeypatch.setattr("app.engine.runner_api.emit", noop)
    raw = step("blocked", "products")
    raw["request"]["path"] = host
    project = SimpleNamespace(settings=project_settings("abc"), sandbox_id="abc")
    case = SimpleNamespace(id=1, version=1, steps=[raw])
    result = asyncio.run(execute_case(None, project, 1, case))
    assert result.error_type == "conn_error" and result.failed_step == 1
    assert "not allowed" in result.error_message
