"""Read one consistent PostgreSQL snapshot for both report formats."""
import math
import re
from collections import Counter
from html import escape
from pathlib import Path
from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException
from jinja2 import Environment, FileSystemLoader, StrictUndefined
from sqlalchemy import text

from app.core.config import settings
from app.schemas import runs as r

# Aggregate each child relation independently to avoid multiplying results by heals or calls.
_QUERY = """
SELECT (SELECT jsonb_build_object('build_id',b.id,'repo',b.repo,'branch',b.branch,'commit_sha',b.commit_sha,
       'pr_number',b.pr_number,'gate',b.gate,'files',b.files) FROM ci_builds b WHERE b.id=t.ci_build_id) AS ci,
       (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM repair_attempts r WHERE r.build_id=t.ci_build_id) AS repairs,
       (SELECT u.is_guest FROM users u JOIN projects p ON p.owner_id=u.id WHERE p.id=t.project_id) AS guest,
       t.id, t.project_id, t.trigger, t.status, t.started_at, t.finished_at,
       t.stats, t.env_snapshot, t.report_token,
       s.id AS selection_id, s.total_count, s.selected_count, s.contract_diff, s.items,
       a.status AS analysis_status, a.clusters, a.summary,
       (SELECT jsonb_agg(row_data ORDER BY row_data.id) FROM (
          SELECT x.id, x.case_id, x.triage, x.quarantined, x.retry_count,x.test_key,
                 COALESCE(c.title,x.external_meta->>'title') AS title, c.case_type, c.category, x.data_row, x.status,
                 x.duration_ms, x.error_type, x.error_message, x.artifacts->>'screenshot' AS screenshot
          FROM run_results x LEFT JOIN test_cases c ON c.id=x.case_id AND c.project_id=t.project_id
          WHERE x.run_id=t.id
       ) row_data) AS results,
       (SELECT jsonb_agg(h ORDER BY h.id) FROM (
          SELECT h.id, h.case_id, c.title AS case_title, h.step_index, h.heal_type,
                 h.before, h.after, h.confidence, h.verify_status, h.decision
          FROM heal_records h JOIN test_cases c ON c.id=h.case_id AND c.project_id=t.project_id
          WHERE h.run_id=t.id
       ) h) AS heals,
       (SELECT jsonb_object_agg(c.id,c.title) FROM test_cases c
          WHERE c.project_id=t.project_id AND c.id=ANY(t.case_ids)) AS titles,
       usage.*
FROM test_runs t
LEFT JOIN selections s ON s.id=t.selection_id AND s.project_id=t.project_id
LEFT JOIN failure_analyses a ON a.run_id=t.id
CROSS JOIN LATERAL (
    SELECT count(*) AS calls, coalesce(sum(prompt_tokens),0) AS prompt_tokens,
           coalesce(sum(completion_tokens),0) AS completion_tokens,
           count(*) FILTER (WHERE cache_hit) AS hits
    FROM llm_calls WHERE run_id=t.id AND project_id=t.project_id
) usage
"""


def overview(results: list[r.Result]) -> r.Overview:
    counts = Counter(x.status for x in results)
    total = len(results)
    durations = sorted(x.duration_ms for x in results)
    by_type = {key: r.Breakdown(total=0, failed=0) for key in ("api", "ui")}
    by_category = {key: r.Breakdown(total=0, failed=0) for key in ("positive", "boundary", "negative", "auth")}
    for x in results:
        for group in (by_type.get(x.case_type), by_category.get(x.category)):
            if group is None:
                continue
            group.total += 1
            group.failed += x.status in ("failed", "error")
    return r.Overview(
        flaky=sum(x.status=="passed" and x.retry_count>0 for x in results),
        quarantined_failed=sum(x.quarantined and x.status=="failed" for x in results),
        total=total, passed=counts["passed"], failed=counts["failed"] + counts["error"],
        healed=counts["healed"], skipped=counts["skipped"],
        pass_rate=counts["passed"] / total if total else 0,
        pass_rate_after_heal=(counts["passed"] + counts["healed"]) / total if total else 0,
        p95_case_ms=durations[math.ceil(.95 * total) - 1] if total else 0,
        by_type=by_type, by_category=by_category,
    )


def describe(change):
    kind = change["kind"]
    label = {"added": "新增必填" if change.get("required") else "新增可选",
             "removed": "移除", "type_changed": "类型变更", "rename": "重命名"}[kind]
    field = change["path"]
    if change.get("rename_of"):
        field = f"{change['rename_of']} → {field}"
    location = "请求" if change["loc"] == "req" else "响应"
    return f"{change['endpoint']} {location}字段{label} {field}"


def selection(row):
    if row.selection_id is None:
        return None
    changes = row.contract_diff["changes"]
    chosen = sorted((i for i in row.items if i["selected"]), key=lambda i: -i["score"])
    return r.ReportSelection(
        selection_id=row.selection_id, total_count=row.total_count, selected_count=row.selected_count,
        compression_ratio=1 - row.selected_count / row.total_count if row.total_count else 0,
        breaking_changes=sum(c["kind"] != "added" or bool(c.get("required")) for c in changes),
        top_changes=[describe(c) for c in changes[:5]],
        top_reasons=[r.TopReason(
            case_id=i["case_id"], title=(row.titles or {}).get(str(i["case_id"]), f"#{i['case_id']}"),
            score=i["score"], reasons=[reason["detail"] for reason in i["reasons"]],
        ) for i in chosen[:5]],
    )


# Assertion failures and rule diagnoses can include response values or HTTP diagnostics.
_CREDENTIAL = re.compile(
    r"""(?i)\b(?:bearer\s+|(?:authorization|cookie|password|token|aitp_session|api[_-]?key)["']?\s*[:=]\s*)(?:bearer\s+)?(?:"[^"]*"|'[^']*'|[^\s,;}]+)"""
)


def redact(message):
    return _CREDENTIAL.sub("[redacted]", message) if message else message


def screenshot(path):
    if not path:
        return None
    name = path.lstrip("/").removeprefix("artifacts/")
    if ".." in name.split("/") or ":" in name or "\\" in name or not name.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
        return None
    return "/artifacts/" + quote(name)


async def build(db, key: int | UUID, *, project_id: int | None = None) -> r.RunReport:
    if isinstance(key, UUID):
        where = " WHERE t.report_token=:key"
    else:
        if project_id is None:
            raise HTTPException(403, "Run access denied")
        where = " WHERE t.id=:key"
    row = (await db.execute(text(_QUERY + where), {"key": key})).one_or_none()
    if not row:
        raise HTTPException(404, "Unknown report")
    if project_id is not None and row.project_id != project_id:
        raise HTTPException(403, "Run access denied")
    active = row.status in ("queued", "running")
    analysis = r.Analysis(status=row.analysis_status or ("running" if active else "skipped"),
                          clusters=row.clusters or [], summary=row.summary or None)
    restricted = project_id is None and not row.guest
    if restricted:
        for cluster in analysis.clusters:
            cluster.root_cause=cluster.category
            cluster.suggestion=""
            cluster.related_chunks=[]
            cluster.kb_doc_id=None
    for cluster in analysis.clusters:
        cluster.root_cause = redact(cluster.root_cause)
        cluster.suggestion = redact(cluster.suggestion)
    clusters = {rid: c.cluster_id for c in analysis.clusters for rid in c.result_ids + c.downstream_result_ids}
    results = []
    for item in row.results or []:
        item["error_message"] = redact(item["error_message"])
        item["screenshot"] = screenshot(item["screenshot"])
        if restricted:
            item.update(title="Test #"+str(item["id"]),error_message=None,test_key=None,data_row=None,screenshot=None,case_id=None)
        results.append(r.Result(**item, cluster_id=clusters.get(item["id"])))
    return r.RunReport(
        ci=row.ci if project_id else None,repairs=(row.repairs or []) if project_id else [],
        run=r.ReportRun(id=row.id, trigger=row.trigger, status=row.status, started_at=row.started_at,
                        finished_at=row.finished_at, duration_ms=(row.stats or {}).get("duration_ms"),
                        env_snapshot=dict(faults={},spec_version="—") if restricted else row.env_snapshot),
        overview=overview(results), selection=None if restricted else selection(row), analysis=analysis, heals=[] if restricted else row.heals or [],
        ai_usage=r.AiUsage(calls=row.calls, prompt_tokens=row.prompt_tokens,
                           completion_tokens=row.completion_tokens, cache_hit_rate=row.hits / row.calls if row.calls else 0),
        results=results, share_url=f"/r/{row.report_token}",
    )


def markdown_text(value):
    line = " ".join(str(value).splitlines())
    return re.sub(r"([\\|\x60*\[\]])", r"\\\1", escape(line, quote=False))


def diff_value(value):
    raw = value["expr"] if "expr" in value else f"{value['strategy']}={value['value']}"
    return " ".join(raw.splitlines())


env = Environment(loader=FileSystemLoader(Path(__file__).parents[1] / "templates"),
                  undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True, keep_trailing_newline=True)
env.filters.update(md=markdown_text, diff=diff_value)
LABELS = {"code_bug": "🐞 代码 Bug", "script_outdated": "🛠 脚本过时",
          "env_timeout": "⏱ 环境超时", "unknown": "❓ 未知"}


def render(report: r.RunReport) -> str:
    faults = [k for k, v in report.run.env_snapshot.faults.model_dump().items() if v]
    return env.get_template("report.md.j2").render(
        run=report.run, o=report.overview, selection=report.selection, analysis=report.analysis,
        heals=report.heals, usage=report.ai_usage, share_url=report.share_url, labels=LABELS,
        failures=[x for x in report.results if x.status in ("failed", "error")],
        faults=", ".join(faults) or "无", base=settings.public_base_url.rstrip("/"),
    )
