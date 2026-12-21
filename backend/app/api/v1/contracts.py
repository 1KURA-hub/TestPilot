"""Authenticated platform operations and report routes."""

from datetime import UTC, datetime
from typing import Annotated

import jsonpatch
from fastapi import APIRouter, Form, HTTPException, Response, UploadFile
from sqlalchemy import func, select as query

from app.core.config import settings
from app.core.redis import redis
from app.core.errors import ErrorResponse
from app.core.security import DB, Identity, Owner, Sandbox, SandboxOwner
from app.api.v1 import reports
from app.api.v1.guest import owned_run
from app.services import analysis as diagnostics, heal
from app.models import HealRecord, TestCase, ApiSpec, CaseRevision, Dataset, KBDocument, Selection, User, LLMCall
from app.schemas import platform as p
from app.schemas import runs as r
from app.services import casegen, datagen, rag
from app.services import selection as regression
from app.services import specs as spec_service
from app.services.cases import owned, references, validate

router = APIRouter(
    responses={
        422: {"model": ErrorResponse},
        501: {"model": ErrorResponse},
        429: {
            "model": ErrorResponse,
            "headers": {
                name: {"schema": {"type": "integer"}} for name in ("Retry-After", "X-RateLimit-Remaining")
            },
        },
    }
)
implemented = APIRouter(responses={401: {"model": ErrorResponse}})


@implemented.get("/system/stats")
async def stats(owner: Identity, db: DB) -> p.Stats:
    now = datetime.now(UTC)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    tokens = await db.scalar(query(func.sum(LLMCall.prompt_tokens + LLMCall.completion_tokens))
                             .where(LLMCall.created_at >= start))
    online = await db.scalar(query(func.count(User.id)).where(User.is_guest, User.expires_at > func.now()))
    queued, active = await redis.pipeline().zcard("arq:queue").zcount(
        "sem:ui", f"({now.timestamp()}", "+inf").execute()
    return p.Stats(queue_length=queued, ui_in_use=active, ui_concurrency=settings.ui_concurrency,
                   tokens_today=tokens or 0, online_guests=online)


@implemented.get("/runs/{id}/heals")
async def heals(id: int, owner: Sandbox, db: DB) -> list[r.Heal]:
    await owned_run(id, owner, db)
    rows = await db.execute(query(HealRecord, TestCase.title).join(
        TestCase, TestCase.id == HealRecord.case_id
    ).filter(HealRecord.run_id == id, TestCase.project_id == owner.project_id).order_by(HealRecord.id))
    return [dict(vars(record), case_title=title) for record, title in rows]


@implemented.post("/cases/confirm")
async def confirm(body: p.CaseIds, owner: Sandbox, db: DB) -> list[p.Case]:
    return await casegen.confirm(db, owner, body.case_ids)


@implemented.put("/cases/{id}")
async def update_case(id: int, body: p.CaseUpdate, owner: Sandbox, db: DB) -> p.Case:
    item = await owned(db, owner, id, True)
    steps = body.model_dump(by_alias=True, exclude_unset=True)["steps"]
    validate(item.case_type, steps)
    db.add(
        CaseRevision(
            case_id=id,
            version=item.version,
            steps=item.steps,
            change_source="human",
            diff=jsonpatch.make_patch(item.steps, steps).patch,
            note=body.note,
        )
    )
    item.title, item.priority, item.tags = body.title, body.priority, body.tags
    item.steps = steps
    item.version += 1
    item.endpoint_refs, item.field_refs = references(steps)
    await db.commit()
    await db.refresh(item)
    return item


@implemented.get("/cases/{id}/revisions")
async def revisions(id: int, owner: Sandbox, db: DB) -> list[p.Revision]:
    await owned(db, owner, id)
    return list(
        await db.scalars(query(CaseRevision).filter_by(case_id=id).order_by(CaseRevision.version.desc()))
    )


@implemented.post("/projects/{pid}/cases/generate")
async def generate_cases(pid: int, body: p.GenerateCases, owner: SandboxOwner, db: DB) -> p.GeneratedCases:
    return await casegen.generate(db, owner, body)


@implemented.post("/projects/{pid}/kb/documents")
async def upload(
    pid: int, file: UploadFile, doc_type: Annotated[p.DocType, Form()], owner: Owner, db: DB
) -> p.UploadResult:
    result = await rag.index(db, owner, file.filename or "", doc_type, await file.read(rag.LIMIT + 1))
    await db.commit()
    return result


@implemented.get("/projects/{pid}/kb/documents")
async def documents(pid: int, owner: Owner, db: DB) -> list[p.Document]:
    return list(await db.scalars(query(KBDocument).filter_by(project_id=pid).order_by(KBDocument.id)))


@implemented.delete("/kb/documents/{id}", status_code=204)
async def delete_document(id: int, owner: Identity, db: DB) -> Response:
    doc = await db.get(KBDocument, id)
    if not doc or doc.project_id != owner.project_id:
        raise HTTPException(403, "Document access denied")
    await db.delete(doc)
    await db.commit()
    return Response(status_code=204)


@implemented.post("/projects/{pid}/kb/search")
async def search(pid: int, body: p.Search, owner: Owner, db: DB) -> list[p.SearchHit]:
    return await rag.search(db, owner, body)


@implemented.post("/projects/{pid}/specs/import")
async def import_spec(pid: int, body: p.LiveSpec | p.RawSpec, owner: Owner, db: DB) -> p.ImportedSpec:
    return await spec_service.ingest(db, owner, body)


@implemented.get("/projects/{pid}/specs")
async def specs(pid: int, owner: Owner, db: DB) -> list[p.Spec]:
    return list(await db.scalars(query(ApiSpec).filter_by(project_id=pid).order_by(ApiSpec.id)))


@implemented.post("/cases/{id}/datasets/generate")
async def generate_dataset(id: int, body: p.GenerateDataset, owner: Sandbox, db: DB) -> p.GeneratedDataset:
    return await datagen.generate(db, owner, id, body)


@implemented.get("/cases/{id}/datasets")
async def datasets(id: int, owner: Sandbox, db: DB) -> list[p.Dataset]:
    await owned(db, owner, id)
    return list(await db.scalars(query(Dataset).filter_by(case_id=id).order_by(Dataset.id)))


@implemented.put("/datasets/{id}")
async def update_dataset(id: int, body: p.DatasetUpdate, owner: Sandbox, db: DB) -> p.Dataset:
    item = await db.get(Dataset, id, with_for_update=True)
    if not item:
        raise HTTPException(404, "Unknown dataset")
    await owned(db, owner, item.case_id)
    item.rows = body.model_dump()["rows"]
    await db.commit()
    return item


@implemented.post("/projects/{pid}/selections")
async def select(pid: int, body: p.SelectCases, owner: SandboxOwner, db: DB) -> p.Selection:
    return await regression.create(db, owner.project_id, body)


@implemented.get("/selections/{id}")
async def selection(id: int, owner: Sandbox, db: DB) -> p.Selection:
    return await regression.owned(db, Selection, id, owner.project_id)


@implemented.post("/heals/{id}/apply")
async def apply_heal(id: int, owner: Sandbox, db: DB) -> r.Heal:
    return await heal.decide(db, owner, id, "applied")


@implemented.post("/heals/{id}/reject")
async def reject_heal(id: int, owner: Sandbox, db: DB) -> r.Heal:
    return await heal.decide(db, owner, id, "rejected")


@implemented.get("/runs/{id}/analysis")
async def analysis(id: int, owner: Identity, db: DB) -> r.Analysis:
    run = await owned_run(id, owner, db)
    item = await diagnostics.load(db, id)
    if item:
        return item
    if run.status in ("queued", "running"):
        return r.Analysis(status="running", clusters=[], summary=None)
    raise HTTPException(404, "Analysis unavailable")


@implemented.post("/runs/{id}/analysis")
async def reanalyze(id: int, owner: Identity, db: DB) -> r.Reanalysis:
    run = await owned_run(id, owner, db)
    item, meta = await diagnostics.analyze(db, run, interactive=True)
    await db.commit()
    return r.Reanalysis(status=item.status, clusters=item.clusters, summary=item.summary, meta=meta)


@implemented.post("/runs/{id}/analysis/clusters/{cid}/to-kb")
async def to_kb(id: int, cid: str, owner: Identity, db: DB, body: r.WriteInsight | None = None) -> r.Insight:
    await owned_run(id, owner, db)
    return await diagnostics.write_insight(db, owner, id, cid, body.edited_root_cause if body else None)


router.include_router(reports.router)
router.include_router(implemented)
