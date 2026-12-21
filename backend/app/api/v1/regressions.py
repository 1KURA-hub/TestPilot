from datetime import UTC, datetime, timedelta
from secrets import compare_digest, token_urlsafe
from typing import Annotated, Literal

from aitp_protocol.generation import Positive
from aitp_protocol.inspection import Branch, Closed, GithubID, Relative, Workflow
from aitp_protocol.snapshot import SHA, Hash, digest
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field
from sqlalchemy import select

from app.api.v1.build_groups import reports
from app.api.v1.knowledge import batches
from app.api.v1.projects import active_repository, require_ci_credential, standard
from app.api.v1.repositories import view
from app.core.security import DB, Identity
from app.models import ApiToken, Build, BuildGroup, RunResult, TestRun
from app.models.git import GitRegression, Note, Snapshot
from app.services.impact import Impact, select_tests

router = APIRouter(tags=["git-regression"])
base = "/repositories/{rid}"
jobs = base + "/regressions"
ci = "/ci" + jobs + "/{id}"
Token = Annotated[ApiToken, Depends(require_ci_credential("ci:sync"))]


class Selection(Closed):
    root: Relative
    commit_sha: SHA
    baseline: SHA | None = None
    exact: bool = False
    extra: list[Hash] = Field(default_factory=list, max_length=2000)


class Task(Closed):
    id: int
    status: Literal["waiting", "running", "expired", "failed", "passed", "incomplete"]
    selection: Impact
    group_id: int | None
    expires_at: datetime | None


class Runner(Closed):
    github_id: GithubID
    workflow: Workflow
    branch: Branch
    event: Literal["push", "workflow_dispatch", "local"]
    commit_sha: SHA
    run_id: Positive
    run_number: Positive
    attempt: Positive


class Grant(Task):
    lease: str
    workdir: str


class Result(Runner):
    lease: str
    group_id: Positive


def display(job):
    data = {k: getattr(job, k) for k in Task.model_fields}
    if job.status == "running" and job.expires_at <= datetime.now(UTC):
        data["status"] = "expired"
    return Task(**data)


async def graph(db, s):
    return {x["key"]: x for b in await batches(db, s) for x in b.items}


async def plan(db, repo, q):
    config = next((x for x in view(repo).roots if x.root == q.root), None)
    if not config:
        raise HTTPException(404, "Unknown root")
    query = (
        select(Snapshot)
        .filter_by(
            repository_id=repo.id,
            root=q.root,
            framework=config.framework,
            branch=repo.default_branch,
            workflow=repo.workflow,
            pr_number=0,
        )
        .order_by(Snapshot.run_number.desc(), Snapshot.attempt.desc())
    )
    snap = await db.scalar(
        query.filter_by(commit_sha=q.commit_sha).where(
            Snapshot.status.in_(["published", "archived"])
        )
    )
    if not snap:
        raise HTTPException(409, "Sync target first")
    prior = q.baseline or (snap.changes or {}).get("baseline")
    old = (
        await db.scalar(
            query.filter_by(commit_sha=prior, status="archived").where(
                Snapshot.run_number < snap.run_number
            )
        )
        if prior
        else None
    )
    items = await graph(db, snap)
    if set(q.extra) - {x.get("test_id") for x in items.values()}:
        raise HTTPException(422, "Unknown Git identity")
    notes = await db.scalars(select(Note).filter_by(snapshot_id=snap.id))
    stale = (
        (await db.scalar(query)).id != snap.id
        or snap.status != "published"
        or (
            repo.inspection
            and repo.inspection["run_number"] >= snap.run_number
            and repo.inspection["commit_sha"] != snap.commit_sha
        )
    )
    return (
        snap,
        select_tests(
            snap, items, await graph(db, old) if old else None, notes, prior, set(q.extra), stale
        ),
        config,
    )


@router.get(base + "/impact")
async def impact(
    rid: int, root: Relative, commit_sha: SHA, who: Identity, db: DB, baseline: SHA | None = None
) -> Impact:
    standard(who)
    repo = await active_repository(db, who.project_id, rid)
    return (await plan(db, repo, Selection(root=root, commit_sha=commit_sha, baseline=baseline)))[1]


@router.post(jobs, status_code=201)
async def create(rid: int, body: Selection, who: Identity, db: DB) -> Task:
    standard(who)
    repo = await active_repository(db, who.project_id, rid, lock=True)
    snap, choice, _ = await plan(db, repo, body)
    if body.exact:
        if snap.status != "published" or body.baseline:
            raise HTTPException(409, "Select the published snapshot without a baseline")
        ids = set(body.extra)
        chosen = [t for t in choice.tests if t.test_id in ids]
        if not ids or len(chosen) != len(ids) or any(not t.instances for t in chosen):
            raise HTTPException(422, "Choose collected Git tests")
        for test in chosen:
            test.reasons = ["manual"]
        choice = choice.model_copy(update=dict(tests=chosen, full=False, reasons=["exact"],
                                                baseline=None, changes=[], candidates=[]))
    if not choice.tests and not choice.full:
        raise HTTPException(409, "Empty selection")
    job = GitRegression(
        repository_id=rid, snapshot_id=snap.id, selection=choice.model_dump(), status="waiting"
    )
    db.add(job)
    await db.flush()
    result = display(job)
    await db.commit()
    return result


@router.get(jobs)
async def history(rid: int, who: Identity, db: DB) -> list[Task]:
    standard(who)
    await active_repository(db, who.project_id, rid)
    return [
        display(x)
        for x in await db.scalars(
            select(GitRegression)
            .filter_by(repository_id=rid)
            .order_by(GitRegression.id.desc())
            .limit(30)
        )
    ]


async def find(db, rid, id):
    job = await db.get(GitRegression, id)
    if not job or job.repository_id != rid:
        raise HTTPException(404, "Unknown regression")
    return job


@router.get(jobs + "/{id}")
async def detail(rid: int, id: int, who: Identity, db: DB) -> Task:
    standard(who)
    await active_repository(db, who.project_id, rid)
    return display(await find(db, rid, id))


async def runner(db, token, rid, id, body):
    if token.repository_id != rid:
        raise HTTPException(403, "Wrong binding")
    repo = await active_repository(db, token.project_id, rid, lock=True)
    job = await find(db, rid, id)
    if (body.github_id, body.workflow, body.branch, body.commit_sha) != (
        repo.github_id,
        repo.workflow,
        repo.default_branch,
        job.selection["commit_sha"],
    ):
        raise HTTPException(403, "Unexpected workflow")
    return repo, job


@router.get("/ci" + jobs + "/pending")
async def pending(rid: int, commit_sha: SHA, token: Token, db: DB) -> list[int]:
    if token.repository_id != rid:
        raise HTTPException(403, "Wrong binding")
    repo = await active_repository(db, token.project_id, rid)
    stmt = (
        select(GitRegression.id)
        .join(Snapshot, Snapshot.id == GitRegression.snapshot_id)
        .filter(GitRegression.repository_id == rid, GitRegression.status == "waiting",
                Snapshot.status == "published", Snapshot.commit_sha == commit_sha,
                Snapshot.workflow == repo.workflow, Snapshot.branch == repo.default_branch)
        .order_by(GitRegression.id).limit(20)
    )
    return list(await db.scalars(stmt))


@router.post(ci + "/claim")
async def claim(rid: int, id: int, body: Runner, token: Token, db: DB) -> Grant:
    repo, job = await runner(db, token, rid, id, body)
    if display(job).status not in ("waiting", "expired"):
        raise HTTPException(409, "Already claimed")
    choice = Impact.model_validate(job.selection)
    snap, current, config = await plan(
        db,
        repo,
        Selection(root=choice.root, commit_sha=choice.commit_sha, baseline=choice.baseline),
    )
    if snap.id != job.snapshot_id:
        raise HTTPException(409, "Snapshot replaced, request again")
    # Newly attached business references may only expand a frozen request.
    if choice.reasons == ["exact"]:
        if snap.status != "published":
            raise HTTPException(409, "Snapshot superseded")
    elif not choice.full:
        selected = {t.test_id: t for t in choice.tests}
        for test in current.tests:
            if test.test_id in selected and "manual" in selected[test.test_id].reasons:
                test.reasons.append("manual")
            selected[test.test_id] = test
        current.tests = list(selected.values())
        job.selection = current.model_dump()
    lease = token_urlsafe(32)
    job.lease_hash = digest(lease)
    job.expires_at = datetime.now(UTC) + timedelta(minutes=30)
    job.source = body.model_dump()
    job.status = "running"
    grant = Grant(**display(job).model_dump(), lease=lease, workdir=config.workdir)
    await db.commit()
    return grant


@router.post(ci + "/report")
async def report(rid: int, id: int, body: Result, token: Token, db: DB) -> Task:
    repo, job = await runner(db, token, rid, id, body)
    if job.source != body.model_dump(include=set(Runner.model_fields)) or not compare_digest(
        job.lease_hash or "", digest(body.lease)
    ):
        raise HTTPException(403, "Invalid lease")
    if job.group_id == body.group_id:
        return display(job)
    if display(job).status != "running":
        raise HTTPException(409, "Expired or completed")
    group = await db.scalar(
        select(BuildGroup).filter_by(
            id=body.group_id,
            repository_id=rid,
            project_id=repo.project_id,
            repo=repo.full_name,
            branch=body.branch,
            commit_sha=body.commit_sha,
            pr_number=None,
            external_run_id=("local-" if body.event == "local" else "") + str(body.run_id),
            attempt=body.attempt,
        )
    )
    if not group or not group.finalized_at:
        raise HTTPException(409, "Expected matching finalized build group")
    (result,) = await reports(db, [group])
    choice = Impact.model_validate(job.selection)
    rows = await db.scalars(
        select(RunResult)
        .join(TestRun, TestRun.id == RunResult.run_id)
        .join(Build, Build.id == TestRun.ci_build_id)
        .where(Build.group_id == group.id, RunResult.external_meta["root"].astext == choice.root)
    )
    seen = {}
    for row in rows:
        meta = row.external_meta
        if row.status in ("passed", "failed") and not row.quarantined and meta.get("git_test"):
            seen.setdefault(meta["git_test"]["sid"], set()).add(
                meta.get("instance") or row.test_key
            )
    complete = bool(choice.tests) and all(
        t.instances
        and (
            set(t.instances) <= seen.get(t.sid, set())
            if choice.framework == "playwright"
            else len(seen.get(t.sid, set())) >= len(t.instances)
        )
        for t in choice.tests
    )
    job.status = result.status if complete else "incomplete"
    job.group_id = group.id
    answer = display(job)
    await db.commit()
    return answer
