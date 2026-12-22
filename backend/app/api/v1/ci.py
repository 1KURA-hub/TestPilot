import asyncio
import hashlib
import json
import math
import shutil
from datetime import datetime, timezone
from typing import Annotated

from aitp_protocol.builds import AllureReport, JobUpload
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Response,
    UploadFile,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, text

from app.api.v1.guest import owned_run
from app.api.v1.projects import require_ci_token, save, standard
from app.core.environments import checked_url, encrypt
from app.core.security import DB, Identity, Owner, require_auth
from app.models import Build, Channel, Delivery, Flakiness, RunResult, TestRun
from app.schemas.runs import Gate, Triage
from app.services import analysis, build_jobs, ci
from app.services.notifications import notify

router = APIRouter()
ReportProject = Annotated[int, Depends(require_ci_token("ci:report"))]
Key = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=300)]


class Failure(BaseModel):
    result_id: int
    test_key: str
    title: str
    triage: Triage
    quarantined: bool


class Ingest(BaseModel):
    build_id: int
    run_id: int
    report_url: str
    summary: dict[str, int]
    failures: list[Failure]
    gate: Gate


async def read_part(part, mb):
    raw = await part.read(mb * ci.MB + 1)
    if len(raw) > mb * ci.MB:
        raise HTTPException(413, "Upload too large")
    return raw


async def lock_project(db, pid):
    await db.execute(text("SELECT pg_advisory_xact_lock(:pid)"), {"pid": pid})


@router.post("/ci/builds", status_code=201, responses={200: {"model": Ingest}})
async def upload(
    pid: ReportProject,
    db: DB,
    key: Key,
    response: Response,
    meta: Annotated[
        str | UploadFile,
        Form(
            description="JSON with repo, branch, commit_sha, external_run_id, attempt, optional environment and pr_number. Grouped uploads also require group_id, job, format and exit_code. Optional matrix, shard, execution_url and original_report_url follow JobResult."
        ),
    ],
    report: Annotated[UploadFile, File()],
    artifacts: Annotated[UploadFile | None, File()] = None,
) -> Ingest:
    raw = await read_part(report, 5)
    archive = await read_part(artifacts, 20) if artifacts else None
    try:
        fields = json.loads(meta if isinstance(meta, str) else await read_part(meta, 1))
        m = ci.Meta.model_validate(fields)
        extra = {k: v for k, v in fields.items() if k not in ci.Meta.model_fields}
        job = (
            JobUpload.model_validate(extra)
            if "group_id" in extra or "job" in extra or extra.get("format") == "allure"
            else None
        )
        allure = job and job.format == "allure"
        data = (AllureReport if allure else ci.Report).model_validate_json(raw)
    except (ValueError, RecursionError):
        raise HTTPException(422, "Invalid CI metadata or report")
    digest = hashlib.sha256(
        m.model_dump_json().encode()
        + (json.dumps(job.model_dump(), sort_keys=True).encode() if job else b"")
        + hashlib.sha256(raw).digest()
        + hashlib.sha256(archive or b"").digest()
    ).hexdigest()
    await lock_project(db, pid)
    build = await db.scalar(select(Build).filter_by(project_id=pid, idempotency_key=key))
    if job:
        group, spec, build = await build_jobs.slot(db, pid, m, job, build)
    if build:
        if build.digest != digest:
            raise HTTPException(409, "Idempotency key reused for different content")
        response.status_code = 200
        run = await db.scalar(select(TestRun).filter_by(ci_build_id=build.id))
        rows = list(
            await db.scalars(select(RunResult).filter_by(run_id=run.id).order_by(RunResult.id))
        )
    else:
        isolated = set(
            await db.scalars(select(Flakiness.test_key).filter_by(project_id=pid, quarantined=True))
        )
        rows = (
            build_jobs.parse_allure(data)
            if allure
            else ci.parse(m, data, set() if job else isolated)
        )
        if job:
            await build_jobs.enrich(db, group, spec, m.environment, rows, isolated)
        durations = sorted(r.duration_ms for r in rows)
        counts = {
            k: sum(r.status == k for r in rows) for k in ("passed", "failed", "skipped", "error")
        }
        counts.update(
            total=len(rows),
            flaky=sum(r.triage["category"] == "flaky" for r in rows),
            quarantined_failed=sum(r.quarantined and r.status == "failed" for r in rows),
            repairable=sum(r.triage["repairable"] for r in rows),
        )
        if job:
            counts.update(
                retries=sum(r.retry_count for r in rows),
                quarantined=sum(r.quarantined for r in rows),
                teardown_failed=sum(r.error_type == "teardown" for r in rows),
            )
        reasons = build_jobs.reasons_for(
            rows, counts, False if allure else data.errors, job.exit_code if job else 0
        )
        fail = bool(reasons)
        build = Build(
            project_id=pid,
            **m.model_dump(),
            idempotency_key=key,
            digest=digest,
            files={},
            summary=counts,
            gate={"should_fail": fail, "reasons": reasons},
        )
        if job:
            build.group_id = group.id
            build.job_key = job.key
            build.job_meta = dict(job.model_dump(), root=spec.root)
        db.add(build)
        await db.flush()
        now = datetime.now(timezone.utc)
        run = TestRun(
            project_id=pid,
            trigger="ci",
            ci_build_id=build.id,
            case_ids=[],
            started_at=now,
            finished_at=now,
            status="failed" if fail else "passed",
            options={"heal_enabled": False, "use_datasets": False},
            env_snapshot={"faults": {}, "spec_version": "external"},
            stats=dict(
                counts,
                failed=counts["failed"] + counts["error"],
                healed=0,
                duration_ms=sum(durations),
                p95_case_ms=durations[math.ceil(0.95 * len(rows)) - 1] if rows else 0,
            ),
        )
        db.add(run)
        await db.flush()
        for row in rows:
            row.run_id = run.id
            db.add(row)
        await db.flush()
        from app.services.flaky import evaluate

        await evaluate(db, run)
        await analysis.analyze(db, run)
        if fail and not job:
            await notify(
                db,
                pid,
                f"failed:{build.id}",
                {
                    "event": "ci.failed",
                    "build_id": build.id,
                    "summary": counts,
                    "report_url": f"/r/{run.report_token}",
                },
            )
        directory = ci.ROOT / str(build.id)
        try:
            if archive is not None:
                build.files = await asyncio.to_thread(
                    ci.unpack, archive, directory, allure=bool(allure)
                )
            await db.commit()
        except Exception:
            await asyncio.to_thread(shutil.rmtree, directory, ignore_errors=True)
            raise
    return Ingest(
        build_id=build.id,
        run_id=run.id,
        report_url=f"/r/{run.report_token}",
        summary=build.summary,
        gate=build.gate,
        failures=[
            {
                "result_id": r.id,
                "test_key": r.test_key,
                "title": r.external_meta["title"],
                "triage": r.triage,
                "quarantined": r.quarantined,
            }
            for r in rows
            if r.status in ("failed", "error")
        ],
    )


@router.get("/runs/{id}/artifacts/{artifact_id}", response_class=FileResponse)
async def download(id: int, artifact_id: str, who: Identity, db: DB):
    require_auth(who)
    run = await owned_run(id, who, db)
    build = await db.get(Build, run.ci_build_id) if run.ci_build_id else None
    if not build or artifact_id not in build.files:
        raise HTTPException(404, "Unknown attachment")
    path = ci.ROOT / str(build.id) / artifact_id
    if not path.is_file():
        raise HTTPException(410, "Attachment expired")
    return FileResponse(
        path,
        media_type="application/octet-stream",
        filename=build.files[artifact_id].split("/")[-1],
        headers={"Cache-Control": "private, no-store"},
    )


class Hook(BaseModel):
    url: str = Field(max_length=2048)
    secret: str = Field(min_length=16, max_length=256)
    enabled: bool = True


class HookInfo(BaseModel):
    configured: bool
    enabled: bool
    deliveries: list[dict] = []


@router.get("/projects/{pid}/webhook")
async def webhook(owner: Owner, db: DB) -> HookInfo:
    require_auth(owner)
    standard(owner)
    hook = await db.scalar(select(Channel).filter_by(project_id=owner.project_id))
    rows = await db.scalars(
        select(Delivery)
        .filter_by(project_id=owner.project_id)
        .order_by(Delivery.id.desc())
        .limit(30)
    )
    return HookInfo(
        configured=bool(hook),
        enabled=bool(hook and hook.enabled),
        deliveries=[
            {
                "event": x.event_key,
                "status": x.status,
                "attempts": x.attempts,
                "error": x.last_error,
            }
            for x in rows
        ],
    )


@router.put("/projects/{pid}/webhook")
async def set_hook(owner: Owner, db: DB, body: Hook) -> HookInfo:
    standard(owner)
    await checked_url(body.url, webhook=True)
    hook = await db.scalar(select(Channel).filter_by(project_id=owner.project_id)) or Channel(
        project_id=owner.project_id
    )
    hook.url_enc, hook.secret_enc, hook.enabled = (
        encrypt(body.url),
        encrypt(body.secret),
        body.enabled,
    )
    db.add(hook)
    await save(db)
    return await webhook(owner, db)


@router.delete("/projects/{pid}/webhook")
async def delete_hook(owner: Owner, db: DB):
    standard(owner)
    hook = await db.scalar(select(Channel).filter_by(project_id=owner.project_id))
    if hook:
        await db.delete(hook)
        await save(db)
    return Response(status_code=204)
