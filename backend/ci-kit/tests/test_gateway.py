import asyncio
import json

import httpx
from aitp_ci import llm_gateway as gateway


def test_gateway_fallback_and_retry(monkeypatch):
    calls = []
    real = httpx.AsyncClient

    def reply(request):
        body = json.loads(request.content)
        calls.append(body)
        if len(calls) == 1:
            assert body["tools"][0]["function"]["strict"]
            return httpx.Response(400)
        assert body["response_format"] == {"type": "json_object"}
        content = (
            "{}"
            if len(calls) == 2
            else json.dumps(
                dict(action="abandon", strategy="original", value="", within=None, reason="insufficient")
            )
        )
        return httpx.Response(
            200,
            json=dict(
                choices=[dict(message=dict(content=content))],
                usage=dict(prompt_tokens=20, completion_tokens=10),
            ),
        )

    monkeypatch.setattr(
        gateway.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(reply), **kw)
    )
    monkeypatch.setenv("AITP_LLM_API_KEY", "fixture")
    client = gateway.Gateway()
    assert asyncio.run(client.choose({})).action == "abandon"
    assert len(calls) == 3 and client.prompt == 40 and client.completion == 20
