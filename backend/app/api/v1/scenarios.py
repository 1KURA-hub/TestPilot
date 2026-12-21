from fnmatch import fnmatchcase
from pathlib import PurePosixPath as Path

from aitp_protocol.generation import ApprovedNative, PlaywrightIntent
from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from app.api.v1.knowledge import Repo, batches, entry
from app.api.v1.projects import active_repository, standard
from app.api.v1.repositories import view
from app.core.security import DB, Identity
from app.models.git import Scenario, ScenarioVersion, Snapshot
from app.schemas.scenarios import (
    ScenarioCreate,
    ScenarioDetail,
    ScenarioInput,
    ScenarioReview,
    ScenarioRevision,
)
from app.services.scenarios import Context, materials

router = APIRouter(tags=["scenarios"])


async def context(db, repo, request, snapshot_id=None):
    config = next(
        (
            r
            for r in view(repo).roots
            if r.root == request.root and r.framework == request.framework
        ),
        None,
    )
    path = Path(request.target_path)
    if (
        not config
        or not any(path.is_relative_to(p) for p in config.case_paths)
        or path.suffix
        not in ([".py"] if request.framework == "pytest" else [".ts", ".mts", ".cts"])
    ):
        raise HTTPException(409, "Invalid test location")
    snap = await db.scalar(
        select(Snapshot).filter_by(
            repository_id=repo.id,
            root=request.root,
            framework=request.framework,
            commit_sha=request.commit_sha,
            pr_number=0,
            status="published",
            branch=repo.default_branch,
            workflow=repo.workflow,
        )
    )
    if not snap or (snapshot_id and snap.id != snapshot_id):
        raise HTTPException(409, "Stale knowledge snapshot")
    entries = {}
    for batch in await batches(db, snap):
        for item in batch.items:
            symbol = entry(repo, snap, item)
            entries[symbol.sid] = symbol
    refs, notes = await materials(db, repo.project_id, snap.id, request, entries)
    return Context(repo, snap, config, request, entries, refs, notes)


def detail(row, versions, stale=False):
    revisions = [ScenarioRevision.model_validate(v, from_attributes=True) for v in versions]
    return ScenarioDetail(
        id=row.id,
        repository_id=row.repository_id,
        snapshot_id=row.snapshot_id,
        request=row.request,
        current=revisions[-1],
        history=revisions[:-1],
        stale=stale,
    )


async def append(db, who, row, versions, action, evidence):
    status = {"reject": "rejected", "duplicate": "duplicate", "confirm": "confirmed"}.get(
        action, "draft" if evidence.blockers else "pending"
    )
    version = ScenarioVersion(
        scenario_id=row.id,
        version=len(versions) + 1,
        author_id=who.user.id,
        action=action,
        status=status,
        evidence=evidence.model_dump(mode="json"),
    )
    db.add(version)
    await db.flush()
    result = detail(row, [*versions, version])
    await db.commit()
    return result


@router.post("/repositories/{rid}/scenarios", status_code=201)
async def create_scenario(
    repo: Repo, who: Identity, db: DB, body: ScenarioCreate
) -> ScenarioDetail:
    request = ScenarioInput.model_validate(body.model_dump(exclude={"design"}))
    rid = repo.id
    if body.design:
        repo = await active_repository(db, who.project_id, rid, lock=True)
        await db.refresh(repo)
    ctx = await context(db, repo, request)
    snapshot_id = ctx.scope["snapshot_id"]
    if body.design:
        evidence = ctx.assess(body.design)
    else:
        # Release the DB connection during inference. Re-read under the publisher lock.
        await db.commit()
        generated = await ctx.generate(who)
        repo = await active_repository(db, who.project_id, rid, lock=True)
        await db.refresh(repo)
        fresh = await context(db, repo, request, snapshot_id)
        if fresh.key != ctx.key:
            raise HTTPException(409, "Knowledge changed during design")
        evidence = fresh.assess(*generated)
    row = Scenario(repository_id=rid, snapshot_id=snapshot_id, request=request.model_dump())
    db.add(row)
    await db.flush()
    return await append(db, who, row, [], "create", evidence)


async def load(db, who, id, lock=False):
    standard(who)
    row = await db.get(Scenario, id)
    if not row:
        raise HTTPException(404, "Unknown scenario")
    repo = await active_repository(db, who.project_id, row.repository_id, lock=lock)
    versions = list(
        await db.scalars(
            select(ScenarioVersion).filter_by(scenario_id=id).order_by(ScenarioVersion.version)
        )
    )
    return row, repo, versions


@router.get("/scenarios/{id}")
async def get_scenario(id: int, who: Identity, db: DB) -> ScenarioDetail:
    row, repo, versions = await load(db, who, id)
    try:
        ctx = await context(db, repo, ScenarioInput.model_validate(row.request), row.snapshot_id)
        stale = ctx.key != versions[-1].evidence["knowledge_digest"]
    except HTTPException as exc:
        if exc.status_code != 409:
            raise
        stale = True
    return detail(row, versions, stale)


@router.post("/scenarios/{id}/review")
async def review_scenario(id: int, who: Identity, db: DB, body: ScenarioReview) -> ScenarioDetail:
    row, repo, versions = await load(db, who, id, True)
    last = ScenarioRevision.model_validate(versions[-1], from_attributes=True)
    if last.version != body.version:
        raise HTTPException(409, "Review version changed")
    ctx = await context(db, repo, ScenarioInput.model_validate(row.request), row.snapshot_id)
    if body.action == "edit":
        evidence = ctx.assess(body.design)
    else:
        previous = last.evidence
        if previous.knowledge_digest != ctx.key or last.status not in ("pending", "draft"):
            raise HTTPException(409, "Refresh and edit before reviewing")
        evidence = ctx.assess(previous.design, previous.model_status, previous.ai)
        if body.action == "confirm" and (evidence.blockers or last.status != "pending"):
            raise HTTPException(409, "Unresolved evidence")
        if intent := body.native:
            design = evidence.design
            selected = intent.selected()
            test = ctx.tests.get(intent.regression)
            target = Path(ctx.request.target_path)
            if isinstance(intent, PlaywrightIntent):
                helpers = ctx.helpers
                if (
                    ctx.request.framework != "playwright"
                    or target.suffix != ".ts"
                    or not any(fnmatchcase(target.name, glob) for glob in ctx.config.discovery)
                    or any(x.path == str(target) for x in (*ctx.tests.values(), *helpers.values()))
                    or not test
                    or test.needs_review
                    or test.parameterized
                    or not set(selected).issubset(design.symbol_ids)
                    or [e.expected for e in design.expectations] != [str(intent.expected)]
                    or not str(intent.expected).strip()
                    or helpers[intent.entry].kind != "custom_test"
                    or intent.entry not in test.dependency_ids
                    or intent.fixture not in test.dependency_ids
                    or helpers[intent.fixture].kind != "fixture"
                    or intent.fixture not in helpers[intent.entry].dependency_ids
                    or helpers[intent.page].kind not in ("page", "class")
                    or intent.page not in helpers[intent.fixture].dependency_ids
                    or bool(intent.component) != bool(intent.field)
                    or (
                        intent.component
                        and (
                            helpers[intent.component].kind not in ("component", "class")
                            or helpers[intent.field].kind != "locator"
                            or intent.field not in helpers[intent.page].dependency_ids
                            or intent.component not in helpers[intent.field].dependency_ids
                        )
                    )
                    or helpers[intent.method].kind != "method"
                    or intent.method not in helpers[intent.component or intent.page].dependency_ids
                    or bool(intent.track) != bool(intent.data_fixture)
                    or (ctx.config.cleanup != "read_only" and not intent.track)
                    or (
                        intent.track
                        and (
                            helpers[intent.data_fixture].kind != "fixture"
                            or intent.data_fixture not in helpers[intent.entry].dependency_ids
                            or helpers[intent.track].kind != "method"
                            or not any(
                                intent.track in helpers[x].dependency_ids
                                for x in helpers[intent.data_fixture].dependency_ids
                            )
                        )
                    )
                ):
                    raise HTTPException(409, "Missing or ambiguous Playwright binding")
            elif (
                target.name in {"conftest.py", "__init__.py", "setup.py"}
                or not target.stem.isidentifier()
                or not any(fnmatchcase(target.name, glob) for glob in ctx.config.discovery)
                or any(x.path == str(target) for x in (*ctx.tests.values(), *ctx.helpers.values()))
                or not test
                or intent.fixture not in test.dependency_ids
                or ctx.request.framework != "pytest"
                or not set(selected).issubset(design.symbol_ids)
                or [e.expected for e in design.expectations] != [str(intent.expected_status)]
                or test.needs_review
                or test.parameterized
                or ctx.helpers[intent.fixture].kind != "fixture"
                or ctx.helpers[intent.client].kind not in ("client", "class")
                or ctx.helpers[intent.method].kind != "method"
                or ctx.helpers[intent.method].path != ctx.helpers[intent.client].path
                or not ctx.helpers[intent.method].name.startswith(
                    ctx.helpers[intent.client].name + "."
                )
                or (intent.assertion and ctx.helpers[intent.assertion].kind != "function")
            ):
                raise HTTPException(409, "Native intent does not match reviewed design")
            errors = []
            pinned = ctx.dependencies(design, errors)
            evidence.native = ApprovedNative(
                intent=intent,
                hashes={sid: x.content_hash for sid, x in {**pinned, test.sid: test}.items()},
            )
        if body.action == "duplicate":
            if body.duplicate_sid not in ctx.tests:
                raise HTTPException(422, "Unknown test")
            evidence.duplicate_sid = body.duplicate_sid
    return await append(db, who, row, versions, body.action, evidence)
