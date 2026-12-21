import asyncio
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid4

import httpx
from sqlalchemy import event, select

from app.core.config import settings
from app.core.db import Session
from app.main import app
from app.models import LLMCall, RunResult, TestRun as Run
from app.schemas.runs import Result, RunReport
from app.services import report
from seeds.probe import guest


def test_overview():
    empty = report.overview([])
    assert empty.total == empty.pass_rate == empty.pass_rate_after_heal == empty.p95_case_ms == 0
    assert set(empty.by_category) == {"positive", "boundary", "negative", "auth"}
    assert set(empty.by_type) == {"api", "ui"}
    rows = [
        Result(id=i, case_id=i, title="case", case_type="ui" if i % 2 else "api",
               category="boundary" if i < 3 else "positive", duration_ms=20-i,
               status=status, data_row=None, error_type=None, error_message=None,
               cluster_id=None, screenshot=None)
        for i, status in enumerate(["healed", "error", "failed", "skipped"] + ["passed"] * 16)
    ]
    overview = report.overview(rows)
    assert overview.p95_case_ms == 19
    assert overview.pass_rate == .8 and overview.pass_rate_after_heal == .85
    assert (overview.failed, overview.healed, overview.skipped) == (2, 1, 1)
    assert overview.by_type["ui"].model_dump() == {"total": 10, "failed": 1}
    assert overview.by_category["boundary"].model_dump() == {"total": 3, "failed": 2}


def stable_markdown(data):
    # Only the generated IDs and clock measurements vary across fresh template installs.
    item = RunReport.model_validate(data)
    item.run.id = 12
    item.run.started_at = datetime(2026, 12, 19, 8, 30, tzinfo=UTC)
    item.run.duration_ms = 120
    item.overview.p95_case_ms = 32
    item.heals[0].case_id = 30
    item.share_url = f"/r/{UUID(int=1)}"
    return report.render(item)


def test_reports(monkeypatch):
    monkeypatch.setattr(settings, "public_base_url", "")
    asyncio.run(routes(monkeypatch))


async def routes(monkeypatch):
    async with (app.router.lifespan_context(app), guest() as (client, owner), guest() as (other, _),
                httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/") as anon):
        demo, baseline = (await client.get(f"projects/{owner.project_id}/runs")).raise_for_status().json()
        rid = demo["id"]
        public = f"public/reports/{demo['report_token']}"
        private = f"runs/{rid}/report"
        for ext in ("", ".md"):
            assert (await anon.get(private + ext)).status_code == 401
            assert (await other.get(private + ext)).status_code == 403
            assert (await anon.get(f"public/reports/{uuid4()}{ext}")).status_code == 404
            for method in ("POST", "PUT", "DELETE", "PATCH"):
                assert (await anon.request(method, public + ext)).status_code == 405

        data = (await anon.get(public)).raise_for_status().json()
        assert data == (await client.get(private)).raise_for_status().json()
        assert data["run"]["id"] == rid and data["share_url"] == "/r/" + demo["report_token"]
        assert not {"project_id", "options", "report_token"} & data["run"].keys()
        assert all(not {"stack", "http_trace", "artifacts"} & x.keys() for x in data["results"])
        assert not {"candidates", "reasoning", "run_result_id"} & data["heals"][0].keys()
        overview = data["overview"]
        assert overview["pass_rate"] == 4/9 and overview["pass_rate_after_heal"] == 5/9
        assert overview["p95_case_ms"] == max(x["duration_ms"] for x in data["results"])
        selected = data["selection"]
        assert selected["selection_id"] == demo["selection_id"]
        assert selected["compression_ratio"] == .625 and selected["breaking_changes"] == 4
        assert any("totalAmount" in change for change in selected["top_changes"])
        assert all(x["case_id"] in demo["case_ids"] and x["reasons"] for x in selected["top_reasons"])
        assert data["heals"][0]["case_id"] in demo["case_ids"]
        cluster, = data["analysis"]["clusters"]
        assert data["analysis"]["summary"]["noise_reduction"] == 1 - 1/4
        assert cluster["root_result_id"] in cluster["result_ids"]
        assert set(cluster["result_ids"]) == {x["id"] for x in data["results"] if x["cluster_id"] == "c1"}
        base = (await client.get(f"runs/{baseline['id']}/report")).raise_for_status().json()
        assert base["selection"] is None and base["overview"]["passed"] == 24
        assert base["ai_usage"]["calls"] == base["ai_usage"]["cache_hit_rate"] == 0

        md = (await anon.get(public + ".md")).raise_for_status()
        assert md.headers["content-type"] == "text/markdown; charset=utf-8"
        assert md.headers["content-disposition"] == f'attachment; filename="aitp-report-run-{rid}.md"'
        assert md.text == (await client.get(private + ".md")).raise_for_status().text
        assert md.text == report.render(RunReport.model_validate(data))
        assert md.text.count("\n## ") == 6 and "未配置 PUBLIC_BASE_URL" in md.text
        assert "```diff\n- $.data.total_amount\n+ $.data.totalAmount\n```" in md.text
        assert stable_markdown(data) == Path(__file__).with_name("golden").joinpath("report.md").read_text()

        async with Session.begin() as db:
            for key, hit in [(rid, True), (rid, False), (None, True)]:
                db.add(LLMCall(run_id=key, project_id=owner.project_id, user_id=owner.user.id,
                               purpose="analyze", model="test", prompt_tokens=11, completion_tokens=5,
                               prompt_cache_hit_tokens=0, latency_ms=1, cache_hit=hit, repair_retries=0))
            result = await db.get(RunResult, cluster["root_result_id"])
            result.artifacts = {"screenshot": "artifacts/r1/test shot.png", "dom_snapshot": "secret.html"}
            result.error_message = "a|b\nAuthorization: Bearer secret-value"
            queued = Run(project_id=owner.project_id, case_ids=demo["case_ids"], status="queued",
                         trigger="manual", options=demo["options"], env_snapshot=demo["env_snapshot"])
            db.add(queued)
        async with Session() as db:
            statements = []
            connection = await db.connection()
            event.listen(connection.sync_connection, "before_cursor_execute",
                         lambda conn, cursor, sql, *args: statements.append(sql))
            item = await report.build(db, UUID(demo["report_token"]))
            assert len(statements) == 1 and statements[0].strip().startswith("SELECT")
            assert not db.dirty and not db.new
            empty = await report.build(db, queued.id, project_id=owner.project_id)
            assert empty.overview.total == 0 and empty.analysis.status == "running"
        assert item.ai_usage.model_dump() == dict(calls=2, prompt_tokens=22, completion_tokens=10, cache_hit_rate=.5)
        assert "secret" not in item.model_dump_json()
        assert "[查看截图](/artifacts/r1/test%20shot.png)" in report.render(item)
        monkeypatch.setattr(settings, "public_base_url", "https://reports.example/")
        exported = (await anon.get(public + ".md")).raise_for_status().text
        assert "[查看截图](https://reports.example/artifacts/r1/test%20shot.png)" in exported
        assert "https://reports.example/r/" in exported and r"a\|b \[redacted\]" in exported
        assert "secret" not in exported
