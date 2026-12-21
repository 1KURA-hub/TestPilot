"""Replay the template's API regression against v2 without charging guest AI quotas."""
import json
from copy import deepcopy
from datetime import UTC, datetime

import httpx
from sqlalchemy import select

from app.api.v1.guest import proxy
from app.core.db import Session
from app.core.redis import redis
from app.engine.runner_api import execute_case
from app.models import ApiSpec, FailureAnalysis, RunResult, TestCase, TestRun
from app.schemas.platform import SelectCases
from app.schemas.runs import RunStats
from app.services import analysis, heal, report, selection


async def compare_amount(client, db, project, run, case, base_id, head):
    # Migrate the request on a copy, then verify the proposed response assertion against v2.
    sample = deepcopy(case)
    step = sample.steps[-1]
    step["request"]["json"]["currency"] = "CNY"
    initial = await execute_case(client, project, run.id, sample)
    if initial.error_type != "path_not_found":
        raise RuntimeError("Expected the renamed order amount in v2")
    previous = await db.scalar(select(RunResult).filter_by(run_id=base_id, case_id=case.id, status="passed"))
    check = step["assert"][-1]
    record = heal.drift(
        json.loads(previous.http_trace[-1]["resp"]["body"]),
        json.loads(initial.http_trace[-1]["resp"]["body"]),
        check["expr"], len(sample.steps), len(step["assert"]) - 1, head.fields_flat, "POST /api/orders",
    )
    if not record or record.verify_status != "passed":
        raise RuntimeError("Expected a declared field rename")
    check.update(expr=record.after["expr"])
    verified = await execute_case(client, project, run.id, sample)
    verified.duration_ms += initial.duration_ms
    await heal.finish(verified, [record])
    if verified.status != "healed":
        raise RuntimeError("Amount verification failed")
    db.add(verified)
    await db.flush()
    record.run_result_id = verified.id
    db.add(record)
    return verified


async def seed_report(project, base_id):
    pid = project.id
    async with Session() as db:
        if await db.scalar(select(TestRun.id).filter_by(project_id=pid, trigger="regression", status="failed")):
            return
        specs = {s.version: s for s in await db.scalars(select(ApiSpec).filter_by(project_id=pid))}
        group = await selection.create(db, pid, SelectCases(
            base_spec_id=specs["1.0"].id, head=specs["2.0"].id,
            change_summary="订单契约升级，创建订单请求新增必填币种", budget_ratio=.375,
        ))
        cases = {c.id: c for c in await db.scalars(select(TestCase).filter_by(project_id=pid))}
        ids = [i["case_id"] for i in group.items if i["selected"]]
        flags = await proxy(project, "PUT", {"contract_v2": True})
        try:
            run = TestRun(project_id=pid, case_ids=ids, selection_id=group.id, trigger="regression",
                          status="running", started_at=datetime.now(UTC),
                          options=dict(heal_enabled=True, use_datasets=False),
                          env_snapshot=dict(faults=flags.model_dump(), spec_version="2.0"))
            db.add(run)
            await db.flush()
            failures = []
            async with httpx.AsyncClient(trust_env=False) as client:
                for cid in ids:
                    case = cases[cid]
                    if case.case_type != "api":
                        raise RuntimeError("Expected an API-only template selection")
                    if case.title == "登录并创建订单":
                        await compare_amount(client, db, project, run, case, base_id, specs["2.0"])
                        continue
                    # Negative tests must reach business validation, not fail on missing currency.
                    if case.category == "negative":
                        case = deepcopy(case)
                        for step in case.steps:
                            if step["request"]["path"] == "/api/orders":
                                step["request"]["json"]["currency"] = "CNY"
                    result = await execute_case(client, project, run.id, case)
                    db.add(result)
                    if result.status == "failed":
                        failures.append(result)
            run.finished_at = datetime.now(UTC)
            await db.flush()
            clusters = analysis.group(failures, set())
            if not clusters:
                raise RuntimeError("Expected incompatible v1 requests")
            for cluster in clusters:
                root = next(x for x in failures if x.id == cluster["root_result_id"])
                body = json.loads(analysis.failure_trace(root)["resp"]["body"])
                if any(e.get("loc") == ["body", "currency"] and e["type"] == "missing"
                       for e in body.get("detail", []) if isinstance(e, dict)):
                    cluster.update(category="script_outdated",
                                   root_cause="创建订单请求缺少契约 v2 新增的必填字段 currency，接口返回 422。",
                                   suggestion="为 v2 请求补充币种，再验证订单金额与支付流程。")
            db.add(FailureAnalysis(run_id=run.id, status="done", clusters=clusters,
                                   summary=analysis.summarize(clusters, failures)))
            run.status = "failed"
            await db.flush()
            overview = (await report.build(db, run.report_token)).overview
            duration = round((run.finished_at - run.started_at).total_seconds() * 1000)
            run.stats = RunStats(**overview.model_dump(), duration_ms=duration).model_dump()
            await db.commit()
            print("Template regression", run.id, run.stats)
        finally:
            await proxy(project, "POST")
            if run.id:
                await redis.delete(f"run:{run.id}:events")
