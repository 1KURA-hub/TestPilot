from typing import Annotated, Literal
from uuid import uuid4

from aitp_protocol import Op, ScopedOp
from aitp_protocol.publication import PublicationSource, PullEvent, RepairPublication
from aitp_protocol.snapshot import Hash
from fastapi import APIRouter, Depends, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.api.v1.ci import lock_project, read_part
from app.api.v1.projects import (
    active_repository,
    require_ci_credential,
    require_ci_token,
)
from app.core.security import DB
from app.models import ApiToken, Attempt, Build, Flakiness, RunResult, TestRun
from app.services import repair_scope
from app.services.ci import ROOT, redact
from app.services.notifications import notify
from app.services.publication import record

router = APIRouter(prefix="/ci")
RepairProject = Annotated[int, Depends(require_ci_token("ci:repair"))]


class Context(BaseModel):
    run_id: int
    report_url: str
    repo: str
    commit_sha: str
    branch: str
    pr_number: int | None
    last_green: str | None
    failures: list[dict]
    grouped: bool


async def get_build(db, pid, id):
    b = await db.get(Build, id)
    if not b or b.project_id != pid:
        raise HTTPException(404, "Unknown build")
    return b


async def eligible(db, pid, bid):
    quarantine = select(Flakiness.test_key).filter_by(project_id=pid, quarantined=True)
    rows = await db.scalars(
        select(RunResult)
        .join(TestRun)
        .where(
            TestRun.project_id == pid,
            TestRun.ci_build_id == bid,
            RunResult.status == "failed",
            RunResult.quarantined.is_(False),
            RunResult.test_key.not_in(quarantine),
        )
        .order_by(RunResult.id)
    )
    return {
        r.id: r
        for r in rows
        if r.triage.get("repairable") and r.triage["category"] == "script_outdated"
    }


@router.get("/builds/{id}/repair-context")
async def context(id: int, pid: RepairProject, db: DB) -> Context:
    b = await get_build(db, pid, id)
    green = await db.scalar(
        select(Build.commit_sha)
        .filter_by(project_id=pid, repo=b.repo, branch=b.branch, environment=b.environment)
        .where(Build.id < b.id, Build.gate["should_fail"].as_boolean().is_(False))
        .order_by(Build.id.desc())
        .limit(1)
    )
    previous = list(await db.scalars(select(Attempt).filter_by(build_id=id)))
    rows = await eligible(db, pid, id)
    run = await db.scalar(select(TestRun).filter_by(ci_build_id=id))
    return Context(
        run_id=run.id,
        report_url=f"/r/{run.report_token}",
        repo=b.repo,
        branch=b.branch,
        commit_sha=b.commit_sha,
        pr_number=b.pr_number,
        last_green=green,
        grouped=bool(b.group_id),
        failures=[
            dict(
                result_id=k,
                scope=await repair_scope.scope(db, b, r) if b.group_id else None,
                previous=[
                    dict(id=a.id, layer=a.layer, status=a.status, ops=a.ops, usage=a.usage)
                    for a in sorted(previous, key=lambda a: a.id)
                    if a.result_id == k
                ],
                **r.external_meta,
            )
            for k, r in (list(rows.items())[:5] if b.group_id else rows.items())
        ],
    )


class Usage(BaseModel):
    prompt_tokens: int = Field(ge=0)
    completion_tokens: int = Field(ge=0)
    duration_ms: int = Field(ge=0)
    tool_steps: int = Field(ge=0, le=20)


class Proposal(BaseModel):
    build_id: int
    result_id: int
    layer: Literal["L1", "L2"]
    parent_id: int | None = None
    ops: list[Op | ScopedOp] = Field(max_length=3)
    diff: str = Field(default="", max_length=8000)
    reason: str = Field(max_length=500)
    candidate_sha256: Hash | None = None
    trace: list[str] = Field(default_factory=list, max_length=20)
    usage: Usage


class Receipt(BaseModel):
    id: int
    status: str


@router.post("/repair/attempts")
async def propose(pid: RepairProject, db: DB, body: Proposal) -> Receipt:
    await lock_project(db, pid)
    b = await get_build(db, pid, body.build_id)
    row = (await eligible(db, pid, b.id)).get(body.result_id)
    if not row:
        raise HTTPException(422, "not_repairable")
    previous = await db.scalar(select(Attempt).filter_by(result_id=row.id, layer=body.layer))
    if previous:
        if (
            previous.evidence.get("candidate_sha256") != body.candidate_sha256
            or previous.ops != [op.model_dump() for op in body.ops]
            or previous.parent_id != body.parent_id
        ):
            raise HTTPException(409, "Conflicting repair replay")
        return previous
    if body.layer == "L2":
        parent = await db.get(Attempt, body.parent_id) if body.parent_id else None
        if (
            not parent
            or parent.result_id != row.id
            or parent.build_id != b.id
            or parent.layer != "L1"
            or parent.status not in ("abandoned", "verify_failed")
        ):
            raise HTTPException(422, "Expected failed L1 for this result")
    elif (
        body.parent_id
        or await db.scalar(
            select(func.count()).select_from(Attempt).filter_by(build_id=b.id, layer="L1")
        )
        >= 5
    ):
        raise HTTPException(422, "Invalid parent or build limit")
    scope = None
    if b.group_id and body.ops:
        if not body.candidate_sha256 or len(body.ops) != 1 or not isinstance(body.ops[0], ScopedOp):
            raise HTTPException(422, "Expected a single scoped operation")
        scope = await repair_scope.validate(db, b, row, body.ops[0])
    elif any(
        isinstance(op, ScopedOp) or op.file != "tests/" + row.external_meta["file"]
        for op in body.ops
    ):
        raise HTTPException(422, "Unexpected test file")
    item = Attempt(
        project_id=pid,
        build_id=b.id,
        result_id=row.id,
        layer=body.layer,
        parent_id=body.parent_id,
        status="proposed" if body.ops else "abandoned",
        ops=[o.model_dump() for o in body.ops],
        diff=redact(body.diff),
        usage=body.usage.model_dump(),
        evidence=dict(
            scope=scope,
            candidate_sha256=body.candidate_sha256,
            reason=redact(body.reason),
            trace=[redact(t[:100]) for t in body.trace],
        ),
        verify={},
    )
    db.add(item)
    await db.commit()
    return item


class Verify(BaseModel):
    passed: int = Field(ge=0, le=3)
    file_passed: bool
    invariant: bool
    covered: list[Hash] = Field(default_factory=list, max_length=2000)
    cleanup_sha256: Hash | None = None
    candidate_sha256: Hash | None = None
    clean: bool = False


class Update(BaseModel):
    status: Literal["verified", "verify_failed", "pr_opened", "abandoned"]
    verify: Verify | None = None
    pr_url: str | None = None


async def fetch(db, id, pid):
    item = await db.scalar(select(Attempt).filter_by(id=id, project_id=pid).with_for_update())
    if not item:
        raise HTTPException(404, "Unknown attempt")
    return item


@router.patch("/repair/attempts/{id}")
async def transition(id: int, pid: RepairProject, body: Update, db: DB) -> Receipt:
    await lock_project(db, pid)
    item = await fetch(db, id, pid)
    if item.status == body.status:
        if body.pr_url and item.pr_url != body.pr_url:
            raise HTTPException(409, "Conflicting PR")
        return item
    if body.status == "pr_opened":
        b = await get_build(db, pid, item.build_id)
        prefix = f"https://github.com/{b.repo}/pull/"
        if (
            b.group_id is not None
            or item.status != "verified"
            or not body.pr_url
            or not body.pr_url.startswith(prefix)
            or not body.pr_url[len(prefix) :].isdigit()
        ):
            raise HTTPException(409, "Expected verified result and matching PR")
        prior = await db.scalar(select(Attempt.pr_url).filter_by(build_id=b.id, status="pr_opened"))
        if prior and prior != body.pr_url:
            raise HTTPException(409, "One PR per build")
        if not prior:
            await notify(
                db,
                pid,
                f"repair:{b.id}",
                dict(event="repair.pr_opened", build_id=b.id, pr_url=body.pr_url),
            )
        item.pr_url = body.pr_url
    elif item.status != "proposed":
        raise HTTPException(409, "Invalid transition")
    else:
        v = body.verify
        if body.status == "verified" and (
            not v
            or v.passed != 3
            or not v.invariant
            or not v.file_passed
            or item.result_id not in await eligible(db, pid, item.build_id)
        ):
            raise HTTPException(409, "Verification incomplete")
        if body.status == "verified" and (scope := item.evidence.get("scope")):
            if (
                not v.clean
                or not v.cleanup_sha256
                or v.candidate_sha256 != item.evidence["candidate_sha256"]
                or sorted(v.covered) != scope["instances"]
            ):
                raise HTTPException(409, "Incomplete caller or cleanup evidence")
        item.verify = v.model_dump(exclude_defaults=True) if v else {}
    item.status = body.status
    await db.commit()
    return item


@router.post("/repair/attempts/{id}/evidence")
async def evidence(
    id: int, pid: RepairProject, db: DB, kind: Literal["before", "after"], file: UploadFile
) -> dict[str, str]:
    await lock_project(db, pid)
    item = await fetch(db, id, pid)
    if kind in item.evidence:
        return {"artifact_id": item.evidence[kind]}
    raw = await read_part(file, 2)
    if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(422, "PNG required")
    build = await get_build(db, pid, item.build_id)
    directory = ROOT / str(build.id)
    directory.mkdir(parents=True, exist_ok=True)
    key = uuid4().hex
    (directory / key).write_bytes(raw)
    build.files = {**build.files, key: f"{id}-{kind}.png"}
    item.evidence = {**item.evidence, kind: key}
    await db.commit()
    return {"artifact_id": key}


Publisher = Annotated[ApiToken, Depends(require_ci_credential("ci:publish"))]
PUB = "/repositories/{rid}/repairs/{id}/publication"


async def publisher(db, token, rid, id, source):
    if token.repository_id != rid:
        raise HTTPException(403, "Wrong binding")
    repo = await active_repository(db, token.project_id, rid, lock=True)
    item = await fetch(db, id, token.project_id)
    build = await get_build(db, token.project_id, item.build_id)
    scope = item.evidence.get("scope")
    if (
        not scope
        or scope["repository_id"] != rid
        or item.status not in ("verified", "pr_opened")
        or (source.github_id, source.branch, source.workflow)
        != (repo.github_id, repo.default_branch, repo.workflow)
    ):
        raise HTTPException(403, "Wrong source or unverified repair")
    saved = item.evidence.get("publication")
    p = (
        RepairPublication.model_validate(saved)
        if saved
        else repair_scope.publication(repo, build, item)
    )
    if (p.repo, p.workflow, p.branch) != (repo.full_name, repo.workflow, repo.default_branch):
        raise HTTPException(409, "Repository changed")
    if not saved:
        row = (await eligible(db, token.project_id, build.id)).get(item.result_id)
        if (
            not row
            or source.action != "publish"
            or source.event != "workflow_dispatch"
            or source.commit_sha != build.commit_sha
            or await repair_scope.validate(db, build, row, ScopedOp.model_validate(item.ops[0]))
            != scope
        ):
            raise HTTPException(409, "Stale or ineligible repair")
        prior = await db.scalar(select(Attempt.id).filter_by(build_id=build.id, status="pr_opened"))
        if prior:
            raise HTTPException(409, "Already published")
    return item, p


@router.post(PUB + "/claim")
async def claim_repair(
    rid: int, id: int, body: PublicationSource, token: Publisher, db: DB
) -> RepairPublication:
    _, p = await publisher(db, token, rid, id, body)
    if p.events and body.action == "publish":
        raise HTTPException(409, "Already published")
    return p


@router.post(PUB + "/events")
async def repair_event(
    rid: int, id: int, body: PullEvent, token: Publisher, db: DB
) -> RepairPublication:
    item, p = await publisher(db, token, rid, id, body)
    if body.action == "publish" and ((p.events and p.events[-1] != body) or body.state != "draft"):
        raise HTTPException(409, "Expected initial Draft PR")
    await record(db, p, body, "playwright")
    item.status = "pr_opened"
    item.pr_url = p.pr_url
    item.evidence = {**item.evidence, "publication": p.model_dump()}
    await db.commit()
    return p
