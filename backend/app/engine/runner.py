import logging
import math
from datetime import timezone, datetime

import httpx
from sqlalchemy import select

from app.core.db import Session
from app.core.redis import redis
from app.engine.events import emit
from app.engine.runner_api import execute_case, parse_step, resolve_url
from app.models import ApiSpec, Dataset, Project, TestCase, TestRun


def parse_steps(case):
    return [parse_step(step) for step in case.steps]


async def execute_run(ctx, run_id):
    async with Session() as db:
        run = await db.get(TestRun, run_id, with_for_update=True)
        if not run or run.status != "queued":
            return
        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        await db.commit()
        try:
            await emit(run_id, "run_started", "running", status="running")
            project = await db.get(Project, run.project_id)
            rows = await db.scalars(select(TestCase).where(TestCase.project_id == project.id,
                                                          TestCase.id.in_(run.case_ids)))
            cases = {case.id: case for case in rows}
            spec = await db.scalar(select(ApiSpec.raw).filter_by(project_id=project.id)
                                   .order_by(ApiSpec.created_at.desc(), ApiSpec.id.desc()).limit(1))
            datasets = {}
            if run.options.get("use_datasets"):
                for dataset in await db.scalars(select(Dataset).where(
                        Dataset.case_id.in_(cases.keys())).order_by(Dataset.id)):
                    datasets.setdefault(dataset.case_id, []).extend(dataset.rows)
            await db.commit()
            durations = []
            passed = 0
            async with httpx.AsyncClient(trust_env=False, follow_redirects=False,
                                         timeout=project.settings["step_timeout_ms"]/1000) as client:
                for cid in run.case_ids:
                    for row in datasets.get(cid, [None]):
                        label = row["name"] if row else None
                        await emit(run_id, "case_started", cases[cid].title, case_id=cid, data_row=label)
                        if cases[cid].case_type == "ui":
                            from app.engine.runner_ui import execute_ui
                            result = await execute_ui(project, run_id, cases[cid], row)
                        else:
                            result = await execute_case(client, project, run_id, cases[cid], row, spec)
                        db.add(result)
                        await db.commit()
                        durations.append(result.duration_ms)
                        passed += result.status == "passed"
                        await emit(run_id, "case_finished", result.status, case_id=cid, data_row=label,
                                   status=result.status, duration_ms=result.duration_ms)
            total = len(durations)
            run.status = "passed" if passed == total else "failed"
            run.finished_at = datetime.now(timezone.utc)
            run.stats = dict(total=total, passed=passed, failed=total-passed, healed=0, skipped=0,
                             duration_ms=round((run.finished_at-run.started_at).total_seconds()*1000),
                             p95_case_ms=sorted(durations)[math.ceil(.95*total)-1] if total else 0)
        except Exception:
            logging.exception("Run %s failed", run_id)
            await db.rollback()
            run = await db.get(TestRun, run_id)
            run.status = "error"
            run.finished_at = datetime.now(timezone.utc)
        await db.commit()
        await emit(run_id, "run_finished", run.status, status=run.status, stats=run.stats)
        await redis.expire(f"run:{run_id}:events", 7200)
