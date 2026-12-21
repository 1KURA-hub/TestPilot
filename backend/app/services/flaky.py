"""Compute one window per touched identity, including a stable quarantine snapshot."""

from app.models import Flakiness, RunResult, TestCase
from sqlalchemy import select, text


async def isolated(db, pid):
    return set(await db.scalars(select(Flakiness.test_key).filter_by(project_id=pid, quarantined=True)))


WINDOW = text("""
WITH history AS (
  SELECT x.id,x.test_key,x.status IN ('passed','healed') AS ok,x.retry_count,
         b.commit_sha,f.isolated_at,x.status,
         COALESCE(x.triage->>'category','') AS category,
         CASE WHEN x.external_meta IS NULL THEN x.error_type END AS platform_error,
         max(x.id) FILTER (WHERE x.status!='passed' OR x.retry_count>0)
           OVER (PARTITION BY x.test_key) AS last_break
    FROM run_results x JOIN test_runs r ON r.id=x.run_id
    JOIN test_flakiness f ON f.project_id=r.project_id AND f.test_key=x.test_key
    LEFT JOIN ci_builds b ON b.id=r.ci_build_id
   WHERE r.project_id=:pid AND x.test_key=ANY(CAST(:keys AS text[]))
     AND x.id>f.reset_after AND x.status!='skipped'
), ranked AS (
  SELECT *, row_number() OVER (PARTITION BY test_key ORDER BY id DESC) AS rn
    FROM history
   WHERE status IN ('passed','failed','healed')
     AND category NOT IN ('env_timeout','code_bug','unexpected')
     AND COALESCE(platform_error,'') NOT IN ('http_5xx','timeout','conn_error','assertion','latency_ms')
), observed AS (
  SELECT *, CASE WHEN commit_sha IS NOT NULL
    THEN lag(ok) OVER (PARTITION BY test_key,commit_sha ORDER BY id) END AS previous
    FROM ranked WHERE rn<=20
)
SELECT test_key,count(*) AS n,max(id) AS last_id,
       avg((ok AND retry_count>0)::int)::float AS retries,
       coalesce(avg((ok<>previous)::int),0)::float AS flips,
       count(*) FILTER (WHERE id>greatest(last_break,isolated_at)) AS streak
  FROM observed GROUP BY test_key
""")


def score(item, window):
    item.sample_size = window.n
    item.retry_pass_rate = window.retries
    item.flip_rate = window.flips
    item.score = round(0.6 * window.retries + 0.4 * window.flips, 8)
    item.consecutive_passes = window.streak
    if item.quarantined:
        if item.source == "auto" and window.streak >= 10:
            item.quarantined = False
            item.source = None
            item.reset_after = window.last_id
    elif window.n >= 5 and item.score >= 0.30:
        item.quarantined = True
        item.source = "auto"
        item.isolated_at = window.last_id
        item.consecutive_passes = 0


async def evaluate(db, run):
    pid = run.project_id
    await db.execute(text("SELECT pg_advisory_xact_lock(:pid)"), {"pid": pid})
    pairs = await db.execute(
        select(RunResult, TestCase.title)
        .outerjoin(TestCase, RunResult.case_id == TestCase.id)
        .where(RunResult.run_id == run.id)
    )
    titles = {r.test_key: title or r.external_meta["title"] for r, title in pairs}
    if not titles:
        return
    items = {
        f.test_key: f
        for f in await db.scalars(
            select(Flakiness).filter_by(project_id=pid).where(Flakiness.test_key.in_(titles))
        )
    }
    for key, title in titles.items():
        if key not in items:
            items[key] = Flakiness(project_id=pid, test_key=key, title=title)
            db.add(items[key])
    await db.flush()
    for window in await db.execute(WINDOW, dict(pid=pid, keys=list(titles))):
        score(items[window.test_key], window)
