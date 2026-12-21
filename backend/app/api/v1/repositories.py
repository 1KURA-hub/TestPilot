from datetime import UTC, datetime
from typing import Annotated, Literal

from aitp_protocol.inspection import (
    Branch,
    Closed,
    DetectedRoot,
    GithubID,
    Inspection,
    Issue,
    Roots,
    Workflow,
)
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field
from sqlalchemy import select, update

from app.api.v1.projects import active_repository, require_ci_credential, save, standard
from app.core.security import DB, Identity, Owner
from app.models import ApiToken, Repository

router = APIRouter(tags=["repositories"])
FullName = Annotated[str, Field(max_length=180, pattern=r"^[\w-]+/[\w-][\w.-]*$")]


class Binding(Closed):
    github_id: GithubID
    full_name: FullName
    default_branch: Branch
    workflow: Workflow


class CreateRepository(Binding):
    roots: Roots = Field(default_factory=list)


class PatchRepository(Closed):
    full_name: FullName | None = None
    default_branch: Branch | None = None
    workflow: Workflow | None = None
    roots: Roots | None = None


class RepositoryView(Binding):
    id: int
    project_id: int
    status: Literal["waiting", "partial", "ready", "failed"]
    commit_sha: str | None
    synced_at: datetime | None
    roots: list[DetectedRoot]
    workflows: list[Workflow]
    issues: list[Issue]


def view(repo: Repository) -> RepositoryView:
    last = Inspection.model_validate(repo.inspection) if repo.inspection else None
    desc = last.description if last else None
    roots = {r.root: r for r in desc.roots} if desc else {}
    for override in repo.overrides:
        root = DetectedRoot(**override, source="manual")
        roots[root.root] = root
    issues = list(desc.issues) if desc else []
    if desc and not roots and not issues:
        issues.append("unsupported_framework")
    if (
        roots
        and all(r.source == "manual" for r in roots.values())
        and "unsupported_framework" in issues
    ):
        issues.remove("unsupported_framework")
    if not desc:
        status = "waiting"
    elif "scan_failed" in issues:
        status = "failed"
    elif issues or any(r.issues for r in roots.values()):
        status = "partial"
    else:
        status = "ready"
    return RepositoryView(
        id=repo.id,
        project_id=repo.project_id,
        github_id=repo.github_id,
        full_name=repo.full_name,
        default_branch=repo.default_branch,
        workflow=repo.workflow,
        status=status,
        commit_sha=last.commit_sha if last else None,
        synced_at=repo.synced_at,
        roots=list(roots.values()),
        workflows=desc.workflows if desc else [],
        issues=issues,
    )


@router.get("/projects/{pid}/repositories")
async def repositories(owner: Owner, db: DB) -> list[RepositoryView]:
    standard(owner)
    query = select(Repository).filter_by(project_id=owner.project_id, unbound_at=None)
    return [view(repo) for repo in await db.scalars(query.order_by(Repository.id))]


@router.post("/projects/{pid}/repositories", status_code=201)
async def bind(owner: Owner, db: DB, body: CreateRepository) -> RepositoryView:
    standard(owner)
    values = body.model_dump()
    repo = Repository(project_id=owner.project_id, overrides=values.pop("roots"), **values)
    db.add(repo)
    await save(db)
    return view(repo)


@router.get("/repositories/{rid}")
async def repository(rid: int, who: Identity, db: DB) -> RepositoryView:
    standard(who)
    return view(await active_repository(db, who.project_id, rid))


@router.patch("/repositories/{rid}")
async def edit_repository(rid: int, who: Identity, db: DB, body: PatchRepository) -> RepositoryView:
    standard(who)
    repo = await active_repository(db, who.project_id, rid, lock=True)
    values = body.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "No changes supplied")
    if "roots" in values:
        repo.overrides = values.pop("roots")
    for key, value in values.items():
        if key in ("workflow", "default_branch") and value != getattr(repo, key):
            repo.inspection = repo.synced_at = None
        setattr(repo, key, value)
    await save(db)
    return view(repo)


@router.delete("/repositories/{rid}", status_code=204)
async def unbind(rid: int, who: Identity, db: DB) -> Response:
    standard(who)
    repo = await active_repository(db, who.project_id, rid, lock=True)
    repo.unbound_at = datetime.now(UTC)
    await db.execute(
        update(ApiToken)
        .filter_by(repository_id=rid, revoked_at=None)
        .values(revoked_at=repo.unbound_at)
    )
    await save(db)
    return Response(status_code=204)


@router.post("/ci/repositories/{rid}/inspect")
async def inspect_repository(
    rid: int,
    body: Inspection,
    db: DB,
    token: Annotated[ApiToken, Depends(require_ci_credential("ci:sync"))],
) -> RepositoryView:
    if token.repository_id != rid:
        raise HTTPException(403, "Repository scope mismatch")
    repo = await active_repository(db, token.project_id, rid, lock=True)
    if (body.github_id, body.branch, body.workflow) != (
        repo.github_id,
        repo.default_branch,
        repo.workflow,
    ):
        raise HTTPException(403, "Unexpected repository, branch or workflow")
    payload = body.model_dump()
    if repo.inspection:
        if repo.inspection == payload:
            return view(repo)
        old = Inspection.model_validate(repo.inspection)
        if (body.run_number, body.attempt) <= (old.run_number, old.attempt) or (
            body.run_number == old.run_number and body.commit_sha != old.commit_sha
        ):
            raise HTTPException(409, "Outdated or conflicting inspection")
    repo.inspection = payload
    repo.synced_at = datetime.now(UTC)
    await save(db)
    return view(repo)
