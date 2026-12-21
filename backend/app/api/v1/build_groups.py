"""One immutable job manifest and one final gate per workflow attempt."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from aitp_protocol.builds import BuildConfig, ExpectedJob, Finish, JobUpload, OpenGroup
from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.api.v1.ci import ReportProject, lock_project
from app.api.v1.projects import active_repository, standard
from app.api.v1.repositories import view
from app.core.security import DB, Identity, Owner
from app.models import Build, BuildGroup, TestRun
from app.models.git import GitRegression
from app.services.notifications import notify

router = APIRouter(tags=["build-groups"])


class JobResult(JobUpload):
    root: str
    build_id: int
    run_id: int
    status: Literal["passed", "failed"]
    summary: dict[str, int]
    reasons: list[str]


class GroupView(OpenGroup):
    id: int
    project_id: int
    created_at: datetime
    finalized_at: datetime | None
    status: Literal["collecting", "passed", "failed"]
    jobs: list[JobResult]
    missing: list[ExpectedJob]
    reasons: list[str]
    summary: dict[str, int]
    conclusion: Finish | None


@router.get("/repositories/{rid}/build-config")
async def config(rid: int, who: Identity, db: DB) -> BuildConfig:
    standard(who)
    repo = await active_repository(db, who.project_id, rid)
    return BuildConfig(jobs=repo.build_jobs)


@router.put("/repositories/{rid}/build-config")
async def configure(rid: int, body: BuildConfig, who: Identity, db: DB) -> BuildConfig:
    standard(who)
    repo = await active_repository(db, who.project_id, rid, lock=True)
    roots = {r.root for r in view(repo).roots}
    if any(j.root not in roots for j in body.jobs):
        raise HTTPException(422, "Unknown test root")
    repo.build_jobs = body.model_dump()["jobs"]
    await db.commit()
    return body


async def reports(db, groups):
    if not groups:
        return []
    by_group = {g.id: {} for g in groups}
    stmt = (
        select(
            Build.group_id,
            Build.job_key,
            Build.job_meta,
            Build.id,
            TestRun.id,
            Build.summary,
            Build.gate,
            TestRun.status,
        )
        .join(TestRun, TestRun.ci_build_id == Build.id)
        .where(Build.group_id.in_(by_group))
    )
    for gid, key, meta, bid, rid, counts, gate, status in await db.execute(stmt):
        by_group[gid][key] = JobResult(
            **meta, build_id=bid, run_id=rid, summary=counts, status=status, reasons=gate["reasons"]
        )
    return [aggregate(g, by_group[g.id]) for g in groups]


def aggregate(group, received):
    missing, jobs = [], []
    reasons = set()
    summary = {}
    for raw in group.expected:
        spec = ExpectedJob.model_validate(raw)
        item = received.get(spec.key)
        if not item:
            missing.append(spec)
            continue
        jobs.append(item)
        reasons.update(item.reasons)
        for key, value in item.summary.items():
            summary[key] = summary.get(key, 0) + value
    status = "collecting"
    if group.finalized_at:
        if missing:
            reasons.add("missing_job")
        reasons.update(k for k, v in group.conclusion.items() if v)
        status = "failed" if reasons else "passed"
    return GroupView.model_validate(
        dict(
            **{k: getattr(group, k) for k in OpenGroup.model_fields},
            id=group.id,
            project_id=group.project_id,
            created_at=group.created_at,
            finalized_at=group.finalized_at,
            conclusion=group.conclusion,
            jobs=jobs,
            missing=missing,
            reasons=sorted(reasons),
            summary=summary,
            status=status,
        )
    )


@router.post("/ci/build-groups")
async def create(body: OpenGroup, pid: ReportProject, db: DB) -> GroupView:
    await lock_project(db, pid)
    repo = await active_repository(db, pid, body.repository_id, lock=True)
    group = await db.scalar(
        select(BuildGroup).filter_by(
            project_id=pid,
            repository_id=repo.id,
            external_run_id=body.external_run_id,
            attempt=body.attempt,
        )
    )
    if group:
        if any(getattr(group, k) != v for k, v in body.model_dump().items()):
            raise HTTPException(409, "Workflow attempt metadata conflict")
    else:
        if repo.full_name != body.repo or body.commit_sha == "0" * 40:
            raise HTTPException(422, "Wrong repository or commit")
        if not repo.build_jobs:
            raise HTTPException(409, "Configure expected jobs first")
        expected = repo.build_jobs
        if body.external_run_id.isdecimal() and body.pr_number is None:
            claims = await db.scalars(select(GitRegression).filter_by(
                repository_id=repo.id, status="running"
            ).where(GitRegression.expires_at > datetime.now(UTC)))
            roots = {x.selection["root"] for x in claims if
                     str(x.source["run_id"]) == body.external_run_id
                     and x.source["attempt"] == body.attempt
                     and x.source["event"] == "workflow_dispatch"
                     and x.source["commit_sha"] == body.commit_sha
                     and x.source["branch"] == body.branch}
            if roots:
                expected = [j for j in expected if j["root"] in roots]
                if {j["root"] for j in expected} != roots:
                    raise HTTPException(409, "Missing regression job configuration")
        group = BuildGroup(project_id=pid, **body.model_dump(), expected=expected)
        db.add(group)
        await db.flush()
    (result,) = await reports(db, [group])
    await db.commit()
    return result


async def owned_group(db, pid, id):
    group = await db.scalar(select(BuildGroup).filter_by(id=id, project_id=pid))
    if not group:
        raise HTTPException(404, "Unknown build group")
    return group


DEFAULT_FINISH = Finish()


@router.post("/ci/build-groups/{id}/finalize")
async def finalize(id: int, pid: ReportProject, db: DB, body: Finish = DEFAULT_FINISH) -> GroupView:
    await lock_project(db, pid)
    group = await owned_group(db, pid, id)
    await active_repository(db, pid, group.repository_id, lock=True)
    if group.finalized_at:
        if group.conclusion != body.model_dump():
            raise HTTPException(409, "Different finalization signal")
        (result,) = await reports(db, [group])
        return result
    group.conclusion = body.model_dump()
    group.finalized_at = datetime.now(UTC)
    (result,) = await reports(db, [group])
    await notify(
        db,
        pid,
        f"group:{id}",
        {
            "event": "ci.finalized",
            "group_id": id,
            "status": result.status,
            "summary": result.summary,
            "reasons": result.reasons,
        },
    )
    await db.commit()
    return result


@router.get("/projects/{pid}/build-groups")
async def listing(
    owner: Owner,
    db: DB,
    repository_id: int | None = None,
    branch: str | None = None,
    commit_sha: str | None = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
) -> list[GroupView]:
    standard(owner)
    stmt = select(BuildGroup).filter_by(project_id=owner.project_id)
    if repository_id is not None:
        stmt = stmt.filter_by(repository_id=repository_id)
    if branch is not None:
        stmt = stmt.filter_by(branch=branch)
    if commit_sha is not None:
        stmt = stmt.where(BuildGroup.commit_sha.startswith(commit_sha, autoescape=True))
    groups = list(await db.scalars(stmt.order_by(BuildGroup.id.desc()).offset(offset).limit(limit)))
    return await reports(db, groups)


@router.get("/build-groups/{id}")
async def detail(id: int, who: Identity, db: DB) -> GroupView:
    standard(who)
    (result,) = await reports(db, [await owned_group(db, who.project_id, id)])
    return result
