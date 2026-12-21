import ast
import asyncio
import json

import httpx
import pytest
from aitp_ci import llm_gateway
from aitp_ci.native import bind, identifier, prepare
from aitp_protocol.generation import NativeIntent
from pydantic import ValidationError


def test_requires_lease(tmp_path):
    with pytest.raises(ValueError, match="lease"):
        asyncio.run(prepare({}, tmp_path, None))


def test_strict_selection(monkeypatch):
    real = httpx.AsyncClient
    symbols = ["1-" + "b" * 64]

    def reply(request):
        data = json.loads(request.content)
        assert data["tools"][0]["function"]["strict"]
        assert json.loads(data["messages"][1]["content"]) == {
            "symbols": symbols,
            "literals": [0, 1],
        }
        answer = json.dumps({"action": "select", "symbols": symbols, "literals": indices})
        message = {"tool_calls": [{"function": {"name": "submit", "arguments": answer}}]}
        return httpx.Response(
            200,
            json={
                "choices": [{"message": message}],
                "usage": {"prompt_tokens": 15, "completion_tokens": 12},
            },
        )

    monkeypatch.setenv("AITP_LLM_API_KEY", "local-test")
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(reply))
    )
    indices = [0, 1]
    asyncio.run(llm_gateway.Gateway().select_native(symbols, 2))
    indices = [1, 0]
    with pytest.raises(ValueError, match="Selection"):
        asyncio.run(llm_gateway.Gateway().select_native(symbols, 2))


def test_binding_and_literal_limits():
    fn = ast.parse("def lookup(self, name, *, size=1): pass").body[0]
    bind(fn, 1, {"name"})
    for keys in [set(), {"self", "name"}, {"name", "other"}]:
        with pytest.raises(ValueError):
            bind(fn, 1, keys)
    for name in ["__getattr__", "class", "a.b", "f()"]:
        with pytest.raises(ValueError):
            identifier(name)
    sid = "1-" + "a" * 64
    data = {
        "fixture": sid,
        "client": sid,
        "method": sid,
        "regression": sid,
        "receiver": "fixture",
        "expected_status": 404,
    }
    for arg in ["print(1)", "../../", "https://host", {"script": "anything"}]:
        with pytest.raises(ValidationError):
            NativeIntent(**data, arguments={"name": arg})
