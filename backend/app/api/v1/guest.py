from datetime import timezone, datetime
from typing import Annotated, Literal

import httpx
from arq import create_pool
from arq.connections import RedisSettings
from fastapi import APIRouter, Header, HTTPException, Query, Request, Response
from sqlalchemy import select

from app.core import ratelimit
from app.core.config import settings
from app.core.environments import environment
from app.core.redis import redis
from app.core.errors import ErrorResponse
from app.core.security import DB, Identity, Owner, Sandbox, SandboxOwner, create_guest
from app.engine.events import event_response
from app.services import selection
from app.models import Build, Selection, CaseRevision, RunResult, TestCase, TestRun
from app.schemas import platform as p
from app.schemas import runs as r

router = APIRouter(
    responses={
        422: {"model": ErrorResponse},
        429: {
            "model": ErrorResponse,
            "headers": {
                k: {"schema": {"type": "integer"}} for k in ("Retry-After", "X-RateLimit-Remaining")
            },
        },
    }
)
private = APIRouter(responses={401: {"model": ErrorResponse}, 403: {"model": ErrorResponse}})


@router.post(
    "/auth/guest",
    responses={
        410: {"model": ErrorResponse},
    },
)
async def guest(db: DB, request: Request, response: Response) -> p.Guest:
    raise HTTPException(
        410,
        "Guest DSL sandbox retired; view the DevFlow read-only report or sign in",
        headers={"Set-Cookie": "aitp_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"},
    )


@private.get("/me")
async def me(identity: Identity, db: DB) -> p.Me:
    if identity.readonly:
        return p.Me(
            **identity.model_dump(),
            quota=p.Quota(ai_remaining=0, runs_remaining=0),
            llm_mode="live",
        )
    from app.services.llm_gateway import quota

    remaining, mode = await quota(identity)
    key = f"rl:runs:{identity.user.id}"
    count = await redis.zcount(key, datetime.now(timezone.utc).timestamp() - 3600, "+inf")
    return p.Me(
        **identity.model_dump(),
        quota=p.Quota(
            ai_remaining=remaining, runs_remaining=max(0, settings.guest_runs_hourly_limit - count)
        ),
        llm_mode=mode,
    )


async def proxy(owner, method="GET", body=None):
    action = "reset" if method == "POST" else "faults"
    path = f"/internal/s/{owner.sandbox_id}/{action}"
    async with httpx.AsyncClient(base_url=settings.internal_target_base, trust_env=False) as client:
        try:
            response = await client.request(method, path, json=body)
            response.raise_for_status()
        except httpx.HTTPError as exc:
            raise HTTPException(502, "Target unavailable") from exc
    if method != "POST":
        return p.Faults.model_validate(response.json())


@private.get("/projects/{pid}/target/faults")
async def get_faults(owner: SandboxOwner) -> p.Faults:
    return await proxy(owner)


@private.put("/projects/{pid}/target/faults")
async def set_faults(owner: SandboxOwner, body: p.Faults) -> p.Faults:
    return await proxy(owner, "PUT", body.model_dump(exclude_unset=True))


@private.post("/projects/{pid}/target/reset", status_code=204)
async def reset(owner: SandboxOwner) -> Response:
    await proxy(owner, "POST")
    return Response(status_code=204)


@private.get("/projects/{pid}/cases")
async def cases(
    owner: SandboxOwner,
    db: DB,
    status: p.CaseStatus | None = None,
    case_type: p.CaseType | None = None,
    category: p.Category | None = None,
) -> list[p.Case]:
    filters = dict(status=status, case_type=case_type, category=category)
    stmt = select(TestCase).filter_by(
        project_id=owner.project_id, **{k: v for k, v in filters.items() if v is not None}
    )
    return list(await db.scalars(stmt.order_by(TestCase.id)))


async def snapshot(owner, env):
    settings = owner.settings
    base = (
        settings["internal_target_base"] if isinstance(settings, dict) else settings.internal_target_base
    )
    if env.base_url != base:
        return dict(environment=env.name, faults={}, spec_version="external")
    flags = await proxy(owner)
    return dict(
        environment=env.name,
        faults=flags.model_dump(),
        spec_version="2.0" if flags.contract_v2 else "1.0",
    )


@private.post("/projects/{pid}/runs", status_code=202, responses={501: {"model": ErrorResponse}})
async def start_run(owner: SandboxOwner, db: DB, body: r.RunCases | r.RunSelection) -> r.Accepted:
    selection_id = None
    if isinstance(body, r.RunSelection):
        group = await selection.owned(db, Selection, body.selection_id, owner.project_id)
        selection_id = group.id
        ids = [entry["case_id"] for entry in group.items if entry["selected"]]
        if not ids:
            raise HTTPException(422, "Empty selection")
    else:
        ids = body.case_ids
    if len(ids) > settings.guest_run_case_limit:
        raise ratelimit.exhausted(f"At most {settings.guest_run_case_limit} cases per run", 1)
    valid = set(
        await db.scalars(
            select(TestCase.id).where(
                TestCase.project_id == owner.project_id,
                TestCase.id.in_(ids),
                TestCase.status == "active",
            )
        )
    )
    if len(valid) != len(ids):
        raise HTTPException(422, "Expected unique active cases from this project")
    env = await environment(db, owner.project_id, body.environment_id)
    item = TestRun(
        environment_id=env.id,
        project_id=owner.project_id,
        case_ids=ids,
        status="queued",
        selection_id=selection_id,
        trigger="regression" if selection_id is not None else "manual",
        options=body.options.model_dump(),
        env_snapshot=await snapshot(owner, env),
    )
    key, ticket = await ratelimit.reserve_run(owner.user.id)
    try:
        db.add(item)
        await db.commit()
        await redis.set(f"rl:run-peer:{item.id}", ratelimit.peer.get() or "local", ex=86400)
        pool = await create_pool(RedisSettings.from_dsn(settings.redis_url))
        try:
            await pool.enqueue_job("execute_run", item.id)
        finally:
            await pool.aclose()
    except Exception as exc:
        await redis.zrem(key, ticket)
        if item.id and db.is_active:
            item.status = "error"
            item.finished_at = datetime.now(timezone.utc)
            await db.commit()
        raise HTTPException(503, "Queue unavailable") from exc
    return r.Accepted(run_id=item.id, report_token=item.report_token)


def summary(row):
    row.duration_ms = row.stats.get("duration_ms") if row.stats else None
    return r.Run.model_validate(row, from_attributes=True)


@private.get("/projects/{pid}/runs")
async def runs(owner: Owner, db: DB) -> list[r.Run]:
    rows = await db.execute(
        select(TestRun, Build)
        .outerjoin(Build, TestRun.ci_build_id == Build.id)
        .where(TestRun.project_id == owner.project_id)
        .order_by(TestRun.id.desc())
    )
    items = []
    for row, b in rows:
        row.ci = (
            dict(
                build_id=b.id,
                repo=b.repo,
                branch=b.branch,
                commit_sha=b.commit_sha,
                pr_number=b.pr_number,
                gate=b.gate,
            )
            if b
            else None
        )
        items.append(summary(row))
    return items


async def owned_run(id, identity, db):
    row = await db.get(TestRun, id)
    if not row:
        raise HTTPException(404, "Unknown run")
    if row.project_id != identity.project_id:
        raise HTTPException(403, "Run access denied")
    return row


@private.get("/runs/{id}")
async def run(id: int, identity: Identity, db: DB) -> r.Run:
    row = await owned_run(id, identity, db)
    if row.ci_build_id:
        b = await db.get(Build, row.ci_build_id)
        row.ci = dict(
            build_id=b.id,
            repo=b.repo,
            branch=b.branch,
            commit_sha=b.commit_sha,
            pr_number=b.pr_number,
            gate=b.gate,
        )
    return summary(row)


CURSOR = r"^[0-9]{1,19}-[0-9]{1,19}$"


@private.get(
    "/runs/{id}/events",
    response_class=Response,
    responses={
        200: {
            "content": {"text/event-stream": {"schema": {"type": "string"}}},
            "headers": {"X-Accel-Buffering": {"schema": {"type": "string", "const": "no"}}},
        }
    },
)
async def events(
    id: int,
    identity: Identity,
    db: DB,
    header: Annotated[str | None, Header(alias="Last-Event-ID", pattern=CURSOR)] = None,
    last_event_id: Annotated[str | None, Query(pattern=CURSOR)] = None,
) -> Response:
    await owned_run(id, identity, db)
    await db.close()
    return event_response(id, header or last_event_id or "0-0")


@private.get("/cases/{id}")
async def case(id: int, identity: Sandbox, db: DB) -> p.Case:
    item = await db.get(TestCase, id)
    if not item:
        raise HTTPException(404, "Unknown case")
    if item.project_id != identity.project_id:
        raise HTTPException(403, "Case access denied")
    return item


def result_fields(row, item):
    return dict(
        id=row.id,
        case_id=row.case_id,
        title=item.title if item else row.external_meta["title"],
        case_type=item.case_type if item else None,
        triage=row.triage,
        test_key=row.test_key,
        retry_count=row.retry_count,
        quarantined=row.quarantined,
        category=item.category if item else None,
        data_row=row.data_row,
        status=row.status,
        duration_ms=row.duration_ms,
        error_type=row.error_type,
        error_message=row.error_message,
        cluster_id=None,
        screenshot=(row.artifacts or {}).get("screenshot"),
    )


@private.get("/runs/{id}/results")
async def results(
    id: int,
    identity: Identity,
    db: DB,
    status: Literal["passed", "failed", "error", "healed", "skipped"] | None = None,
) -> list[r.Result]:
    await owned_run(id, identity, db)
    stmt = (
        select(RunResult, TestCase)
        .outerjoin(
            TestCase, (TestCase.id == RunResult.case_id) & (TestCase.project_id == identity.project_id)
        )
        .where(RunResult.run_id == id)
        .order_by(RunResult.id)
    )
    if status:
        stmt = stmt.where(RunResult.status == status)
    return [r.Result(**result_fields(row, item)) for row, item in await db.execute(stmt)]


@private.get("/runs/{id}/results/{rid}")
async def result(id: int, rid: int, identity: Identity, db: DB) -> r.ResultDetail:
    await owned_run(id, identity, db)
    row = await db.scalar(select(RunResult).filter_by(id=rid, run_id=id))
    if not row:
        raise HTTPException(404, "Unknown result")
    if row.case_id is None:
        return r.ResultDetail(
            **result_fields(row, None),
            external_meta=row.external_meta,
            case_version=None,
            steps=None,
            failed_step=None,
            http_trace=[],
            stack=None,
            artifacts=dict(screenshot=None, dom_snapshot=None),
            fingerprint=row.fingerprint,
        )
    item = await case(row.case_id, identity, db)
    steps = item.steps
    if row.case_version != item.version:
        steps = await db.scalar(
            select(CaseRevision.steps).filter_by(case_id=item.id, version=row.case_version)
        )
        if steps is None:
            raise HTTPException(404, "Case revision unavailable")
    return r.ResultDetail(
        **result_fields(row, item),
        case_version=row.case_version,
        failed_step=row.failed_step,
        steps=steps,
        http_trace=row.http_trace,
        stack=row.stack,
        artifacts={"screenshot": None, "dom_snapshot": None, **row.artifacts},
        fingerprint=row.fingerprint,
    )


router.include_router(private)
