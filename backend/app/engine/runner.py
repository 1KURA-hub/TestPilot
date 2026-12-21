import asyncio
import logging
import math
from datetime import timezone, datetime, timedelta

import httpx
from sqlalchemy import select, update

from app.core.db import Session
from app.core.environments import runtime
from app.services.flaky import evaluate, isolated
from app.core.redis import redis
from app.engine.events import emit
from app.engine.runner_api import execute_case, parse_step, resolve_url as resolve_url
from app.services.analysis import analyze
from app.models import FailureAnalysis, ApiSpec, Dataset, Project, TestCase, TestRun, User


def parse_steps(case):
    return [parse_step(step) for step in case.steps]


RUN_TIMEOUT = 300


async def reap_interrupted(ctx):
    # Cancellation handlers cannot run when an entire worker process is killed.
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=RUN_TIMEOUT + 60)
    async with Session() as db:
        rows = (
            await db.execute(
                select(TestRun.id, TestRun.started_at)
                .where(TestRun.status == "running", TestRun.started_at < cutoff)
                .limit(50)
            )
        ).all()
    for rid, started in rows:
        await finish_interrupted(rid, started)


async def execute_run(ctx, run_id):
    claimed = []
    try:
        await _execute(run_id, claimed)
    except (asyncio.CancelledError, Exception):
        # A duplicate job must never terminate a run started by another worker.
        if claimed:
            await asyncio.shield(finish_interrupted(run_id, claimed[0]))
        raise


async def finish_interrupted(run_id, started_at):
    async with Session.begin() as db:
        stmt = (
            update(TestRun)
            .where(TestRun.id == run_id, TestRun.status == "running", TestRun.started_at == started_at)
            .values(status="error", finished_at=datetime.now(timezone.utc))
            .returning(TestRun.id)
        )
        changed = await db.scalar(stmt)
    if changed is not None:
        try:
            await emit(run_id, "run_finished", "error", status="error", stats=None)
            await redis.expire(f"run:{run_id}:events", 7200)
        except Exception:
            logging.exception("SSE unavailable after interruption of run %s", run_id)


async def _execute(run_id, claimed):
    async with Session() as db:
        run = await db.get(TestRun, run_id, with_for_update=True)
        if not run or run.status != "queued":
            return
        project = await db.get(Project, run.project_id)
        if not project.is_template and not (await db.get(User, project.owner_id)).is_guest:
            run.status = "error"
            run.finished_at = datetime.now(timezone.utc)
            await db.commit()
            return
        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        claimed.append(run.started_at)
        await db.commit()
        try:
            await emit(run_id, "run_started", "running", status="running")

            project = await runtime(db, project, run.environment_id)
            rows = await db.scalars(
                select(TestCase).where(TestCase.project_id == project.id, TestCase.id.in_(run.case_ids))
            )
            cases = {case.id: case for case in rows}
            spec = await db.scalar(
                select(ApiSpec)
                .where(
                    ApiSpec.project_id == project.id,
                    (ApiSpec.source == "upload")
                    | (ApiSpec.version == run.env_snapshot.get("spec_version")),
                )
                .order_by(ApiSpec.created_at.desc(), ApiSpec.id.desc())
                .limit(1)
            )
            datasets = {}
            if run.options.get("use_datasets"):
                for dataset in await db.scalars(
                    select(Dataset).where(Dataset.case_id.in_(cases.keys())).order_by(Dataset.id)
                ):
                    if not dataset.rows:
                        raise ValueError("Empty dataset for case %s" % dataset.case_id)
                    datasets.setdefault(dataset.case_id, []).extend(dataset.rows)
            if set(cases) != set(run.case_ids) or any(c.status != "active" for c in cases.values()):
                raise ValueError("Suite or selection changed before execution")
            await db.commit()
            durations = []

            quarantined = await isolated(db, run.project_id)
            passed = healed = isolated_failed = 0
            async with httpx.AsyncClient(
                trust_env=False,
                follow_redirects=False,
                timeout=project.settings["step_timeout_ms"] / 1000,
            ) as client:
                for cid in run.case_ids:
                    for row in datasets.get(cid, [None]):
                        label = row["name"] if row else None
                        await emit(run_id, "case_started", cases[cid].title, case_id=cid, data_row=label)
                        key = f"case:{cid}:env:{run.environment_id}:row:{label!r}"
                        records = (
                            []
                            if run.options.get("heal_enabled")
                            and key not in quarantined
                            and not getattr(project, "sensitive", False)
                            else None
                        )
                        if cases[cid].case_type == "ui":
                            from app.engine.runner_ui import execute_ui

                            result = await execute_ui(project, run_id, cases[cid], row, records)
                        else:
                            result = await execute_case(
                                client,
                                project,
                                run_id,
                                cases[cid],
                                row,
                                spec.raw if spec else None,
                                records,
                                spec.fields_flat if spec else [],
                            )
                        result.test_key = key
                        result.quarantined = result.test_key in quarantined
                        isolated_failed += result.quarantined and result.status == "failed"
                        db.add(result)
                        if records:
                            await db.flush()
                            for record in records:
                                record.run_result_id = result.id
                                db.add(record)
                        await db.commit()
                        durations.append(result.duration_ms)
                        healed += result.status == "healed"
                        passed += result.status == "passed"
                        await emit(
                            run_id,
                            "case_finished",
                            result.status,
                            case_id=cid,
                            data_row=label,
                            status=result.status,
                            duration_ms=result.duration_ms,
                        )
            total = len(durations)
            run.status = "passed" if passed + healed + isolated_failed == total and total else "failed"
            run.finished_at = datetime.now(timezone.utc)
            run.stats = dict(
                flaky=0,
                quarantined_failed=isolated_failed,
                total=total,
                passed=passed,
                failed=total - passed - healed,
                healed=healed,
                skipped=0,
                duration_ms=round((run.finished_at - run.started_at).total_seconds() * 1000),
                p95_case_ms=sorted(durations)[math.ceil(0.95 * total) - 1] if total else 0,
            )
        except Exception:
            logging.exception("Run %s failed", run_id)
            await db.rollback()
            run = await db.get(TestRun, run_id)
            run.status = "error"
            run.finished_at = datetime.now(timezone.utc)
        try:
            async with db.begin_nested():
                analysis, _ = await analyze(db, run)
        except Exception:
            logging.exception("Analysis failed for run %s", run_id)
            analysis = FailureAnalysis(run_id=run_id, status="failed", clusters=[], summary=None)
            db.add(analysis)
        if run.status != "error":
            await evaluate(db, run)
        await db.commit()
        await emit(run_id, "analysis_ready", analysis.status, status=analysis.status)
        await emit(run_id, "run_finished", run.status, status=run.status, stats=run.stats)
        await redis.expire(f"run:{run_id}:events", 7200)
