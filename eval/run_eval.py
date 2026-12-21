"""Run in an isolated worker container with make eval [MODE=live]."""
import argparse
import asyncio
import json
from contextlib import asynccontextmanager
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import httpx
import yaml
from fastapi import HTTPException
from sqlalchemy import delete, select

from app.core.config import settings
from app.core.db import Session, engine
from app.core.redis import redis
from app.core.security import clone
from app.engine.browser_pool import pool
from app.engine.runner import execute_run
from app.engine.runner_api import execute_case
from app.models import ApiSpec, FailureAnalysis, HealRecord, LLMCall, Project, RunResult, TestCase, TestRun, User
from app.schemas.platform import Faults, SelectCases
from app.services import llm_gateway, selection
from app.services.cases import validate
from seeds.minimal import login, project_settings, step
from worker.cleanup import remove_artifacts

ROOT = Path(__file__).parent
MATRIX = yaml.safe_load((ROOT / "fault_matrix.yaml").read_text())


async def mock_chat(owner, purpose, output, instructions, candidates, action):
    # No access to variant IDs, expected selectors, categories or case outcomes.
    if purpose != "heal":
        raise HTTPException(503, "rule-only diagnosis")
    for index, node in enumerate(candidates):
        if ((action["kind"] == "click" and action["intent"] in node["text"])
                or (action["kind"] == "fill" and action["intent"] in node.get("placeholder", ""))):
            return output(candidate_index=index, confidence=1.0, reasoning="DOM intent match",
                          locator=dict(strategy="css", value=node["unique_css"])), None
    raise HTTPException(422, "No matching candidate")


@asynccontextmanager
async def sandbox():
    sbx = uuid4().hex[:12]
    async with Session.begin() as db:
        source = await db.scalar(select(Project.id).filter_by(is_template=True))
        if not source:
            raise RuntimeError("Run make seed first")
        user = User(username="eval_" + sbx, is_guest=True,
                    expires_at=datetime.now(timezone.utc) + timedelta(hours=1))
        db.add(user)
        await db.flush()
        project = Project(owner_id=user.id, name="eval", sandbox_id=sbx, settings=project_settings(sbx))
        db.add(project)
        await db.flush()
        await clone(db, source, project.id)
    try:
        yield project
    finally:
        async with Session.begin() as db:
            for rid in await db.scalars(select(TestRun.id).filter_by(project_id=project.id)):
                remove_artifacts(rid)
                await redis.delete(f"run:{rid}:events")
            await db.execute(delete(User).where(User.id == user.id))
        await redis.delete(f"target:state:{sbx}", f"target:faults:{sbx}")


async def faults(project, flags):
    async with httpx.AsyncClient(base_url=settings.internal_target_base, trust_env=False) as client:
        body = Faults(**flags).model_dump()
        response = await client.put(f"/internal/s/{project.sandbox_id}/faults", json=body)
        if response.raise_for_status().json() != body:
            raise RuntimeError("Fault switch mismatch")


async def run(project, cases, flags, heal=False):
    async with Session.begin() as db:
        row = TestRun(project_id=project.id, case_ids=[c.id for c in cases], trigger="eval", status="queued",
                      options=dict(heal_enabled=heal, use_datasets=False),
                      env_snapshot=dict(faults=Faults(**flags).model_dump(),
                                        spec_version="2.0" if flags.get("contract_v2") else "1.0"))
        db.add(row)
    await execute_run({}, row.id)
    async with Session() as db:
        results = list(await db.scalars(select(RunResult).filter_by(run_id=row.id).order_by(RunResult.id)))
        if len(results) != len(cases) or (await db.get(TestRun, row.id)).status == "error":
            raise RuntimeError(f"Incomplete run {row.id}")
        return results


async def selection_score(project, cases, specs):
    config = MATRIX["selection"]
    if len(cases) != 24:
        raise RuntimeError("Expected 24 seed cases")
    await faults(project, {})
    baseline = await run(project, cases.values(), {})
    if any(r.status != "passed" for r in baseline):
        raise RuntimeError("Unhealthy v1 baseline")
    await faults(project, config["faults"])
    async with Session() as db:
        group = await selection.create(db, project.id, SelectCases(
            base_spec_id=specs["1.0"].id, head="target_live", change_summary=config["summary"],
            budget_ratio=config["budget_ratio"]))
    chosen = {i["case_id"] for i in group.items if i["selected"]}
    # Freeze the set before observing the independent full-suite oracle.
    results = await run(project, cases.values(), config["faults"])
    affected = {x.case_id for x in results if x.status == "failed"}
    return dict(total=len(cases), selected=len(chosen), affected=len(affected), recalled=len(affected & chosen),
                fault_recall=len(affected & chosen)/len(affected) if affected else 0,
                compression_ratio=1-len(chosen)/len(cases), faults=config["faults"],
                details=[dict(title=c.title, selected=c.id in chosen, failed=c.id in affected) for c in cases.values()])


async def add_case(project, title, kind, steps):
    validate(kind, steps)
    async with Session.begin() as db:
        case = TestCase(project_id=project.id, title=title, steps=steps, case_type=kind, category="positive",
                        priority=1, status="active", source="manual", endpoint_refs=[], field_refs=[], tags=[], citations=[])
        db.add(case)
    return case


async def drift_score(project, specs):
    await faults(project, {})
    async with httpx.AsyncClient(base_url=project.settings["internal_target_base"], trust_env=False) as client:
        token = (await client.post("api/auth/token", json=login["request"]["json"])).raise_for_status().json()["token"]
        created = await client.post("api/orders", headers={"Authorization": "Bearer " + token},
                                    json={"sku_id": 1, "quantity": 1})
        oid = created.raise_for_status().json()["data"]["order_id"]
        check = step("query", "orders/{{data.id|" + oid + "}}", protected=True)
        check["assert"].append(dict(type="jsonpath", expr="$.data.total_amount", op="eq", value=100))
        case = await add_case(project, "订单金额字段", "api", [login, check])
        base, = await run(project, [case], {})
        if base.status != "passed":
            raise RuntimeError("No passing response for field comparison")
        await faults(project, {"contract_v2": True})
        details = []
        for scenario in MATRIX["drift"]:
            records = []
            result = await execute_case(client, project, base.run_id, case, records=records,
                                        fields=specs[scenario["contract"]].fields_flat)
            expr = records[0].after["expr"] if records else None
            details.append(dict(**scenario, actual=result.status, proposed=expr, error=result.error_message,
                                correct=result.status == scenario["expected"] and expr == scenario["expr"]
                                and len(records) == 1 and records[0].verify_status ==
                                ("passed" if scenario["expected"] == "healed" else "failed")))
        return details


async def locator_score(project, cases):
    flags = {"ui_v2": True}
    await faults(project, flags)

    async def element(name, title):
        batch = []
        for variant in MATRIX["ui"]:
            steps = deepcopy(cases[title].steps)
            steps[0]["url"] += "?variant=" + str(variant["variant"])
            batch.append(await add_case(project, f"{title}-{variant['variant']}", "ui", steps))
        results = await run(project, batch, flags, heal=True)
        async with Session() as db:
            records = {h.run_result_id: h for h in await db.scalars(
                select(HealRecord).filter_by(run_id=results[0].run_id))}
        details = []
        for variant, result in zip(MATRIX["ui"], results):
            record = records.get(result.id)
            actual = record.after["value"] if record else None
            expected = "#" + variant[name]
            details.append(dict(variant=variant["variant"], element=name, expected=expected, actual=actual,
                                status=result.status, duration_ms=result.duration_ms, error=result.error_type,
                                success=result.status == "healed" and actual == expected
                                and record.verify_status == "passed", dom=result.artifacts.get("dom_tokens", [])))
        return details

    buttons, coupons = await asyncio.gather(element("button", "确认下单"), element("coupon", "满百券预览"))
    return buttons + coupons


async def diagnosis_score(project, cases):
    samples = []
    failed = clusters = correct = total = 0
    for scenario in MATRIX["analysis"]:
        flags = scenario["faults"]
        await faults(project, flags)
        async with Session.begin() as db:
            row = await db.get(Project, project.id)
            row.settings = dict(project.settings, step_timeout_ms=scenario.get("timeout_ms", 10000))
        results = await run(project, [cases[t] for t in scenario["cases"]], flags)
        async with Session() as db:
            analysis = await db.scalar(select(FailureAnalysis).filter_by(run_id=results[0].run_id))
        if not analysis or analysis.status != "done":
            raise RuntimeError(f"Missing failure analysis for {flags}")
        labels = {i: c["category"] for c in analysis.clusters for i in c["result_ids"] + c["downstream_result_ids"]}
        clusters += len(analysis.clusters)
        for title, result in zip(scenario["cases"], results):
            actual = labels.get(result.id)
            failed += result.status == "failed"
            total += 1
            correct += actual == scenario["expected"]
            samples.append(dict(case=title, faults=flags, expected=scenario["expected"], actual=actual,
                                status=result.status, error=result.error_type, duration_ms=result.duration_ms))
    return dict(n=total, correct=correct, failed=failed, clusters=clusters, classification_acc=correct/total,
                noise_reduction=1-clusters/failed if failed else 0, details=samples)


async def evaluate(mode):
    if mode == "mock":
        llm_gateway.chat = mock_chat
        settings.embed_api_key = ""
    elif not settings.llm_api_key:
        raise RuntimeError("live requires LLM_API_KEY")
    async with sandbox() as project:
        async with Session() as db:
            cases = {c.title: c for c in await db.scalars(select(TestCase).filter_by(project_id=project.id))}
            specs = {s.version: s for s in await db.scalars(select(ApiSpec).filter_by(project_id=project.id))}
        print("Evaluating v1/v2 selection and API drift", flush=True)
        selected = await selection_score(project, cases, specs)
        drift = await drift_score(project, specs)
        print("Evaluating 12 Chromium locator scenarios", flush=True)
        ui = await locator_score(project, cases)
        print("Evaluating injected failure categories", flush=True)
        diagnosis = await diagnosis_score(project, cases)
        async with Session() as db:
            calls = list(await db.scalars(select(LLMCall).filter_by(project_id=project.id)))
        successes = sum(x["success"] for x in ui)
        false = sum(x["status"] == "healed" and not x["success"] for x in ui)
        false += sum(x["actual"] == "healed" and not x["correct"] for x in drift)
        attempts = len(ui) + len(drift)
        heal = dict(locator=dict(n=len(ui), successes=successes, success_rate=successes/len(ui), details=ui),
                    drift=dict(n=len(drift), details=drift), false_heals=false, attempts=attempts,
                    false_heal_rate=false/attempts)
        checks = {
            "heal.locator.success_rate >= 0.80": len(ui) == 12 and successes/len(ui) >= .8,
            "heal.false_heal_rate == 0": false == 0,
            "drift declared and undeclared": len(drift) == 2 and all(x["correct"] for x in drift),
            "selection.fault_recall == 1.0": selected["fault_recall"] == 1,
            "selection.compression_ratio >= 0.50": selected["compression_ratio"] >= .5,
            "analysis.classification_acc >= 0.85": diagnosis["classification_acc"] >= .85,
            "analysis.noise_reduction >= 0.50": diagnosis["noise_reduction"] >= .5,
        }
        return dict(mode=mode, provider="DOM heuristic and rule diagnosis" if mode == "mock" else settings.llm_model,
                    calls=len(calls), cache_hits=sum(c.cache_hit for c in calls), errors=sum(bool(c.error) for c in calls),
                    generated_at=datetime.now(timezone.utc).isoformat(), heal=heal, selection=selected,
                    analysis=diagnosis, checks=checks)


async def main(mode):
    try:
        data = await evaluate(mode)
        (ROOT / "report.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        for section in ("heal", "selection", "analysis"):
            print(section, dict(locator_success_rate=data["heal"]["locator"]["success_rate"],
                                false_heal_rate=data["heal"]["false_heal_rate"]) if section == "heal" else
                  {k: v for k, v in data[section].items() if k != "details"})
        for label, ok in data["checks"].items():
            print("PASS" if ok else "FAIL", label)
        return 0 if all(data["checks"].values()) else 1
    finally:
        await pool.close(None)
        await redis.aclose()
        await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["mock", "live"], default="mock")
    raise SystemExit(asyncio.run(main(parser.parse_args().mode)))
