import asyncio
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from app.core.db import Session
from app.main import app
from app.models import LLMCall
from app.schemas.platform import Guest
from app.services import llm_gateway as gateway
from fastapi import HTTPException
from pydantic import BaseModel
from seeds.probe import checkout, guest, run
from sqlalchemy import select
from tests.test_v3 import account


class Output(BaseModel):
    count: int


def test_gateway(monkeypatch):
    asyncio.run(check_gateway(monkeypatch))


async def check_gateway(monkeypatch):
    async with account() as (client, _, data, _):
        me = (await client.get("me")).raise_for_status().json()
        parsed = Guest.model_validate(me)
        owner = parsed.model_copy(update={"user": parsed.user.model_copy(update={"is_guest": True})})
        uid = uuid4().hex
        monkeypatch.setattr(gateway, "keys", lambda owner: (uid, uid + "budget"))
        monkeypatch.setattr(gateway.settings, "llm_api_key", "test")
        monkeypatch.setattr(gateway.settings, "guest_ai_daily_limit", 2)
        requests = []

        async def post(url, key, body):
            requests.append(body)
            if len(requests) == 2:
                raise httpx.HTTPError("unsupported")
            raw = '{"count":1}'
            if "tools" in body:
                assert body["tools"][0]["function"]["parameters"]["additionalProperties"] is False
                message = dict(tool_calls=[dict(function=dict(arguments=raw))])
            else:
                assert body["response_format"]["type"] == "json_object"
                message = dict(content="{}" if len(requests) == 3 else raw)
            return dict(
                choices=[dict(message=message)],
                usage=dict(prompt_tokens=3, completion_tokens=2, prompt_cache_hit_tokens=1),
            )

        monkeypatch.setattr(gateway, "post", post)

        async def ask(n):
            return await gateway.chat(owner, "casegen", Output, uid, [], n)

        assert (await ask(1))[0].count == 1
        assert (await ask(1))[1].cache_hit
        assert (await client.get("me")).json()["quota"]["ai_remaining"] == 1
        assert (await ask(2))[1].tokens == 10
        assert len(requests) == 4
        with pytest.raises(HTTPException) as exc:
            await ask(3)
        assert exc.value.status_code == 429 and exc.value.headers["Retry-After"]
        monkeypatch.setattr(gateway.settings, "llm_daily_token_budget", 15)
        assert (await client.get("me")).json()["llm_mode"] == "cache_only"
        assert (await ask(2))[1].cache_hit
        with pytest.raises(HTTPException) as exc:
            await ask(4)
        assert exc.value.status_code == 429 and exc.value.detail == "cache_only"
        assert exc.value.headers["X-RateLimit-Remaining"] == "0"
        async with Session() as db:
            rows = list(
                await db.scalars(
                    select(LLMCall).filter_by(project_id=owner.project_id).order_by(LLMCall.id)
                )
            )
            assert len(rows) == 6 and rows[0].mode == "strict" and rows[1].cache_hit
            assert rows[2].mode == "json_object" and rows[2].repair_retries == 1
            assert rows[2].schema_valid and rows[2].prompt_cache_hit_tokens == 2 and rows[-1].error


def test_ui_and_edits():
    asyncio.run(check_ui())


async def check_ui():
    """DSL UI edit/run HTTP endpoints are retired (HTTP 410)."""
    async with account() as (client, root, _, _):
        assert (await client.get("cases/1")).status_code == 410
        assert (await client.get("cases/1/revisions")).status_code == 410
        assert (await client.post(root + "/runs", json={"case_ids": [1]})).status_code == 410


def test_pool_drains_before_restart():
    from unittest.mock import AsyncMock, MagicMock
    import sys
    from types import SimpleNamespace
    from app.engine.browser_pool import BrowserPool

    async def exercise():
        browser = MagicMock()
        browser.new_context = AsyncMock()
        browser.close = AsyncMock()
        pool = BrowserPool()
        pool.driver = MagicMock()
        pool.driver.chromium.launch = AsyncMock(return_value=browser)
        pool.browser = browser
        pool.count = 49
        await pool.acquire()
        pending = asyncio.create_task(pool.acquire())
        await asyncio.sleep(0)
        assert not pending.done() and pool.count == 50
        browser.close.assert_not_called()
        async with pool.condition:
            pool.active -= 1
            pool.condition.notify_all()
        await asyncio.wait_for(pending,1)
        browser.close.assert_awaited_once()
        assert pool.count == 1

    from unittest.mock import patch
    with patch.dict(sys.modules, {"playwright.async_api":SimpleNamespace(async_playwright=None)}):
        asyncio.run(exercise())
