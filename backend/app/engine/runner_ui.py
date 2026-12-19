import re
from pathlib import Path
from time import monotonic
from uuid import uuid4

import async_timeout
from playwright.async_api import TimeoutError as BrowserTimeout
from playwright.async_api import expect

from app.engine.browser_pool import allowed, pool
from app.engine.events import emit
from app.engine.variables import Variables
from app.models import RunResult


def locate(page, selector):
    kind, value = selector["strategy"], selector["value"]
    if kind == "role":
        match = re.fullmatch(r'(\w+)(?:\[name=["\x27]?([^"\x27\]]+)["\x27]?\])?', value)
        return page.get_by_role(match[1], name=match[2])
    if kind == "css":
        return page.locator("css=" + value)
    return (page.get_by_test_id if kind == "testid" else page.get_by_text)(value)


async def perform(page, step, project):
    kind = step["kind"]
    if kind == "goto":
        if not allowed(step["url"], project):
            raise ValueError("Target not allowed")
        return await page.goto(step["url"])
    locator = locate(page, step["locator"])
    if kind == "click":
        await locator.click()
    elif kind == "fill":
        await locator.fill(str(step["value"]))
    elif kind == "expect_text":
        await expect(locator).to_contain_text(step["contains"], timeout=9900)
    elif kind == "expect_visible":
        await expect(locator).to_be_visible(timeout=9900)
    else:
        raise ValueError("Unknown UI action")


async def execute_ui(project, run_id, case, row):
    variables = Variables(row or {}, {"target_base": project.settings["internal_target_base"]})
    result = RunResult(
        run_id=run_id,
        case_id=case.id,
        case_version=case.version,
        data_row=(row or {}).get("name"),
        status="passed",
        artifacts={},
        http_trace=[],
    )
    async with pool.context(project) as context:
        page = await context.new_page()
        page.set_default_timeout(9800)
        start = monotonic()
        try:
            async with async_timeout.timeout(60):
                for index, raw in enumerate(case.steps, 1):
                    async with async_timeout.timeout(10):
                        await perform(page, variables.render(raw), project)
                    await emit(run_id, "step_log", raw["kind"], case_id=case.id, step=index)
        except Exception as exc:
            result.failed_step = index
            result.status = "failed"
            result.error_type = (
                "locator_not_found"
                if isinstance(exc, BrowserTimeout)
                else "timeout"
                if isinstance(exc, TimeoutError)
                else "assertion"
            )
            result.error_message = str(exc)[:2000] or result.error_type
            base = Path(f"/artifacts/r{run_id}/c{case.id}_{uuid4().hex}")
            base.parent.mkdir(parents=True, exist_ok=True)
            base.with_suffix(".html").write_text(await page.content())
            await page.screenshot(path=base.with_suffix(".png"), timeout=4000)
            result.artifacts = dict(screenshot=str(base) + ".png", dom_snapshot=str(base) + ".html")
        result.duration_ms = round((monotonic() - start) * 1000)
        return result
