"""Run in the Playwright worker image through make test."""
import asyncio
import secrets
from types import SimpleNamespace

import httpx

from app.core.config import settings
from app.core.db import engine
from app.core.redis import redis
from app.engine.browser_pool import pool
from app.engine.runner_ui import execute_ui
from app.services import heal
from seeds.catalog import ui_cases
from seeds.minimal import project_settings


def test_ui_v2(monkeypatch, tmp_path):
    asyncio.run(browser_check(monkeypatch, tmp_path))


async def browser_check(monkeypatch, tmp_path):
    sbx = secrets.token_hex(6)
    rid = -int(sbx, 16)
    calls = []

    async def choose(owner, purpose, output, instructions, candidates, step):
        calls.append(step["kind"])
        index = next(i for i, n in enumerate(candidates) if n["unique_css"] == "#btn-confirm-v2")
        return output(candidate_index=index, locator=dict(strategy="css", value="#btn-confirm-v2"),
                      confidence=.91, reasoning="确认下单"), None

    monkeypatch.setattr(heal.llm_gateway, "chat", choose)
    monkeypatch.setattr("app.engine.runner_ui.Path", lambda path: tmp_path / path.split("/")[-1])
    steps = next(s for title, _, s in ui_cases() if title == "确认下单")
    case = SimpleNamespace(id=1, version=1, steps=steps, case_type="ui")
    project = SimpleNamespace(id=rid, sandbox_id=sbx, settings=project_settings(sbx), owner_id=rid)
    async with httpx.AsyncClient(base_url=settings.internal_target_base, trust_env=False) as client:
        try:
            root = "/internal/s/" + sbx
            (await client.put(root + "/faults", json={"ui_v2": True})).raise_for_status()
            records = []
            result = await execute_ui(project, rid, case, None, records)
            assert result.status == "healed", result.error_message
            record, = records
            assert record.verify_status == "passed" and record.step_index == 4
            assert result.artifacts["dom_tokens"][0]["tokens_after"] > 0
            heal.apply(case, record)
            assert case.steps[3]["locator"]["value"] == "#btn-confirm-v2"
            assert (await execute_ui(project, rid, case, None)).status == "passed"
            case.steps[-1]["contains"] = "不存在的提示"
            records = []
            failed = await execute_ui(project, rid, case, None, records)
            assert failed.status == "failed" and failed.failed_step == 5
            assert calls == ["click"] and not records
        finally:
            await pool.close(None)
            await client.post(root + "/reset")
            await redis.delete(f"run:{rid}:events")
            await redis.aclose()
            await engine.dispose()
