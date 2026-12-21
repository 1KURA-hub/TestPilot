import json
from datetime import UTC, datetime, timedelta
from fnmatch import fnmatchcase
from pathlib import PurePosixPath
from secrets import compare_digest, token_hex
from typing import Annotated, Literal, get_args

from aitp_protocol.generation import (
    Claim,
    DiffSummary,
    Evidence,
    Lease,
    Phase,
    PlaywrightIntent,
    Positive,
    Renewal,
    Report,
)
from aitp_protocol.inspection import Closed
from aitp_protocol.publication import Publication, PublicationSource, PullEvent
from aitp_protocol.snapshot import digest
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select

from app.api.v1.projects import active_repository, require_ci_credential, standard
from app.api.v1.repositories import view
from app.api.v1.scenarios import context, load
from app.core.security import DB, Identity
from app.models import ApiToken
from app.models.git import Generation, GenerationAttempt, Scenario, ScenarioVersion
from app.schemas.scenarios import ScenarioInput, ScenarioRevision
from app.services.publication import record

router = APIRouter(tags=["generations"])
Token = Annotated[ApiToken, Depends(require_ci_credential("ci:generate"))]
CI = "/ci/repositories/{rid}/generations"
PHASES = get_args(Phase)
RETRYABLE = {"expired", "failed"}


class Start(Closed):
    version: Positive


class Retry(Closed):
    attempt: Positive


class Availability(Closed):
    enabled: bool
    reasons: list[str]
    generation_id: int | None


class Attempt(Closed):
    number: int
    status: (
        Phase
        | Literal[
            "waiting",
            "expired",
            "failed",
            "assertion_failed",
            "cleanup_blocked",
            "blocked",
            "verified",
        ]
    )
    created_at: datetime
    expires_at: datetime | None
    report_url: str | None
    evidence: Evidence | None


class Detail(Closed):
    id: int
    scenario_id: int
    repository_id: int
    snapshot_id: int
    request: ScenarioInput
    approval: ScenarioRevision
    expected_collection: int
    attempts: list[Attempt]
    stale: bool
    retryable: bool
    publish_blockers: list[str]
    publication: Publication | None


class Grant(Closed):
    task: Detail
    lease: str
    expires_at: datetime


async def reasons(db, repo, row, version):
    issues = []
    if not version.evidence.get("native"):
        issues.append("native_generation_not_authorized")
    if version.status != "confirmed" or version.evidence["blockers"]:
        issues.append("approval_required")
    request = ScenarioInput.model_validate(row.request)
    try:
        ctx = await context(db, repo, request, row.snapshot_id)
        if ctx.key != version.evidence["knowledge_digest"]:
            issues.append("stale")
    except HTTPException as exc:
        if exc.status_code != 409:
            raise
        issues.append("stale")
    return issues


def require_ready(issues):
    if issues:
        raise HTTPException(
            403 if "native_generation_not_authorized" in issues else 409,
            ", ".join(issues),
        )


def state(a):
    if a.status in PHASES and a.expires_at <= datetime.now(UTC):
        return "expired"
    return a.status


async def history(db, task):
    return list(
        await db.scalars(
            select(GenerationAttempt)
            .filter_by(generation_id=task.id)
            .order_by(GenerationAttempt.number)
        )
    )


def detail(repo, row, version, task, attempts, issues):
    return Detail(
        id=task.id,
        scenario_id=row.id,
        repository_id=repo.id,
        snapshot_id=row.snapshot_id,
        request=row.request,
        approval=ScenarioRevision.model_validate(version, from_attributes=True),
        expected_collection=1,
        stale="stale" in issues,
        publish_blockers=blockers(repo, row, task, attempts[-1], issues),
        publication=task.publication,
        retryable=not issues and state(attempts[-1]) in RETRYABLE,
        attempts=[
            Attempt(
                number=a.number,
                status=state(a),
                created_at=a.created_at,
                expires_at=a.expires_at,
                evidence=a.evidence,
                report_url=f"https://github.com/{repo.full_name}/actions/runs/{a.run_id}"
                if a.run_id
                else None,
            )
            for a in attempts
        ],
    )


async def enqueue(db, task, attempts):
    a = GenerationAttempt(generation_id=task.id, number=len(attempts) + 1, status="waiting")
    db.add(a)
    await db.flush()
    attempts.append(a)


@router.get("/scenarios/{id}/generations")
async def availability(id: int, who: Identity, db: DB) -> Availability:
    row, repo, versions = await load(db, who, id)
    issues = await reasons(db, repo, row, versions[-1])
    task_id = await db.scalar(select(Generation.id).filter_by(version_id=versions[-1].id))
    return Availability(enabled=not issues, reasons=issues, generation_id=task_id)


@router.post("/scenarios/{id}/generations")
async def start(id: int, body: Start, who: Identity, db: DB) -> Detail:
    row, repo, versions = await load(db, who, id, True)
    version = versions[-1]
    if version.version != body.version:
        raise HTTPException(409, "Approval changed")
    require_ready(await reasons(db, repo, row, version))
    task = await db.scalar(select(Generation).filter_by(version_id=version.id))
    if task:
        attempts = await history(db, task)
    else:
        task = Generation(version_id=version.id)
        db.add(task)
        await db.flush()
        attempts = []
        await enqueue(db, task, attempts)
    result = detail(repo, row, version, task, attempts, [])
    await db.commit()
    return result


async def lookup(db, pid, id, rid=None):
    task = await db.get(Generation, id)
    if not task:
        raise HTTPException(404, "Unknown generation")
    version = await db.get(ScenarioVersion, task.version_id)
    row = await db.get(Scenario, version.scenario_id)
    if rid is not None and rid != row.repository_id:
        raise HTTPException(403, "Wrong repository")
    repo = await active_repository(db, pid, row.repository_id, lock=True)
    await db.refresh(task)  # Read publication after taking the repository lock.
    current = await db.scalar(
        select(ScenarioVersion.id)
        .filter_by(scenario_id=row.id)
        .order_by(ScenarioVersion.version.desc())
        .limit(1)
    )
    issues = await reasons(db, repo, row, version)
    if current != version.id:
        issues.append("stale")
    return repo, row, version, task, await history(db, task), issues


@router.get("/generations/{id}")
async def get_generation(id: int, who: Identity, db: DB) -> Detail:
    standard(who)
    return detail(*await lookup(db, who.project_id, id))


@router.post("/generations/{id}/retry")
async def retry(id: int, body: Retry, who: Identity, db: DB) -> Detail:
    standard(who)
    data = await lookup(db, who.project_id, id)
    _repo, _row, _version, task, attempts, issues = data
    require_ready(issues)
    if body.attempt > len(attempts) or state(attempts[body.attempt - 1]) not in RETRYABLE:
        raise HTTPException(409, "Attempt cannot be retried")
    if body.attempt == len(attempts):
        await enqueue(db, task, attempts)
    result = detail(*data)
    await db.commit()
    return result


async def runner(db, token, rid, body, id):
    if token.repository_id != rid or body.generation_id != id:
        raise HTTPException(403, "Wrong binding")
    data = await lookup(db, token.project_id, id, rid)
    repo, row, _, _, attempts, issues = data
    require_ready(issues)
    if (body.github_id, body.workflow, body.branch) != (
        repo.github_id,
        repo.workflow,
        repo.default_branch,
    ):
        raise HTTPException(403, "Unexpected source")
    a = attempts[-1]
    if body.commit_sha != row.request["commit_sha"] or body.attempt != a.number:
        raise HTTPException(409, "Stale checkout or attempt")
    if isinstance(body, Lease) and (
        a.run_id != body.run_id
        or not compare_digest(a.lease_hash or "", digest(body.lease))
        or state(a) == "expired"
    ):
        raise HTTPException(409, "Invalid lease")
    return data, a


@router.post(CI + "/claim")
async def claim(rid: int, body: Claim, token: Token, db: DB) -> Grant:
    data, a = await runner(db, token, rid, body, body.generation_id)
    if a.status != "waiting":
        raise HTTPException(409, "Already claimed")
    now = datetime.now(UTC)
    key = token_hex(32)
    a.status, a.run_id, a.lease_hash = "generating", body.run_id, digest(key)
    a.expires_at, a.deadline = now + timedelta(minutes=2), now + timedelta(minutes=30)
    result = Grant(task=detail(*data), lease=key, expires_at=a.expires_at)
    await db.commit()
    return result


@router.post(CI + "/{id}/renew")
async def renew(rid: int, id: int, body: Renewal, token: Token, db: DB) -> datetime:
    _, a = await runner(db, token, rid, body, id)
    if a.status not in PHASES or PHASES.index(body.phase) < PHASES.index(a.status):
        raise HTTPException(409, "Invalid phase")
    a.status = body.phase
    a.expires_at = min(datetime.now(UTC) + timedelta(minutes=2), a.deadline)
    await db.commit()
    return a.expires_at


@router.post(CI + "/{id}/report")
async def report(rid: int, id: int, body: Report, token: Token, db: DB) -> Detail:
    data, a = await runner(db, token, rid, body, id)
    evidence = body.evidence.model_dump()
    if a.status in PHASES:
        verdict = body.evidence.verdict()
        if verdict == "verified":
            approval = data[2].evidence
            intent = approval["native"]["intent"]
            names = {s["sid"]: s["name"] for s in approval["symbols"]}
            summary = body.evidence.diff
            if a.status != "cleanup":
                raise HTTPException(409, "Cleanup phase required")
            if data[1].request["framework"] == "playwright":
                if summary != PlaywrightIntent.model_validate(intent).summary():
                    raise HTTPException(409, "Evidence differs from approved UI task")
            elif (
                not isinstance(summary, DiffSummary)
                or summary.fixture != names[intent["fixture"]]
                or summary.method != names[intent["method"]].split(".")[-1]
                or sorted(summary.parameters) != sorted(intent["arguments"])
                or summary.expected_status != intent["expected_status"]
            ):
                raise HTTPException(409, "Evidence differs from approved task")
        a.status = verdict
        a.evidence = evidence
    elif a.evidence != evidence:
        raise HTTPException(409, "Result already recorded")
    result = detail(*data)
    await db.commit()
    return result


Publisher = Annotated[ApiToken, Depends(require_ci_credential("ci:publish"))]
PUB = CI + "/{id}/publication"


def blockers(repo, row, task, a, issues):
    errors = list(issues)
    if task.publication:
        errors.append("already_requested")
    if (
        a.status != "verified"
        or not a.run_id
        or not a.evidence
        or Evidence.model_validate(a.evidence).verdict() != "verified"
    ):
        errors.append("verification_required")
    info = view(repo)
    request = row.request
    if info.commit_sha and info.commit_sha != request["commit_sha"]:
        errors.append("source_changed")
    path = PurePosixPath(request["target_path"])
    if any(x.startswith(".") for x in path.parts) or not any(
        c.root == request["root"]
        and c.framework == request["framework"]
        and path.is_relative_to(c.workdir)
        and path.is_relative_to(c.root)
        and any(path.is_relative_to(d) for d in c.case_paths)
        and any(fnmatchcase(path.name, pat) for pat in c.discovery)
        for c in info.roots
    ):
        errors.append("outside_test_root")
    return errors


def fingerprint(value):
    return digest(json.dumps(value, sort_keys=True))


def publication(repo, row, v, task, attempts, issues):
    a = attempts[-1]
    r = row.request
    sha = a.evidence["candidate_sha256"]
    config = next(c for c in view(repo).roots if c.root == r["root"])
    return Publication(
        project_id=repo.project_id,
        repository_id=repo.id,
        github_id=repo.github_id,
        repo=repo.full_name,
        workflow=repo.workflow,
        branch=repo.default_branch,
        generation_id=task.id,
        scenario_id=row.id,
        version=v.version,
        attempt=a.number,
        baseline=r["commit_sha"],
        candidate_sha256=sha,
        artifact_sha256=a.evidence["artifact_sha256"],
        approval_digest=fingerprint(v.evidence),
        evidence_digest=fingerprint(a.evidence),
        head_branch=f"aitp/{repo.id}-{task.id}-{sha[:20]}",
        root=r["root"],
        workdir=config.workdir,
        path=r["target_path"],
        name="test_reviewed_status"
        if r["framework"] == "pytest"
        else f"aitp scenario {row.id} version {v.version}",
    )


@router.post("/generations/{id}/publish")
async def publish_generation(id: int, who: Identity, db: DB) -> Detail:
    standard(who)
    data = await lookup(db, who.project_id, id)
    repo, row, _, task, attempts, issues = data
    if not task.publication:
        require_ready(blockers(repo, row, task, attempts[-1], issues))
        task.publication = publication(*data).model_dump()
    result = detail(*data)
    await db.commit()
    return result


async def publisher(db, token, rid, id, body):
    if token.repository_id != rid:
        raise HTTPException(403, "Wrong binding")
    data = await lookup(db, token.project_id, id, rid)
    repo, row, _, task, attempts, issues = data
    if not task.publication:
        raise HTTPException(409, "Publication not requested")
    p = Publication.model_validate(task.publication)
    if (body.github_id, body.workflow, body.branch) != (
        repo.github_id,
        repo.workflow,
        repo.default_branch,
    ) or (p.github_id, p.workflow, p.branch, p.repo, p.project_id, p.repository_id) != (
        body.github_id,
        body.workflow,
        body.branch,
        repo.full_name,
        token.project_id,
        rid,
    ):
        raise HTTPException(403, "Unexpected workflow source")
    if body.action == "publish":
        if body.event != "workflow_dispatch" or body.commit_sha != p.baseline:
            raise HTTPException(409, "Baseline mismatch")
        if not p.events:
            require_ready(
                [
                    x
                    for x in blockers(repo, row, task, attempts[-1], issues)
                    if x != "already_requested"
                ]
            )
            if p != publication(*data):
                raise HTTPException(409, "Publication inputs changed")
    return data, p


@router.post(PUB + "/claim")
async def publication_claim(
    rid: int, id: int, body: PublicationSource, token: Publisher, db: DB
) -> Detail:
    data, p = await publisher(db, token, rid, id, body)
    if body.action == "publish" and p.events:
        raise HTTPException(409, "Already published, observe existing PR")
    return detail(*data)


@router.post(PUB + "/events")
async def publication_event(
    rid: int, id: int, body: PullEvent, token: Publisher, db: DB
) -> Publication:
    data, p = await publisher(db, token, rid, id, body)
    if body.action == "publish" and p.events and body != p.events[-1]:
        raise HTTPException(409, "Already published")
    await record(db, p, body, data[1].request["framework"])
    data[3].publication = p.model_dump()
    await db.commit()
    return p
