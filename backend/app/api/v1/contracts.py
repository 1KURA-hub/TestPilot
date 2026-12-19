"""D1 route declarations. Replace individual stubs as each feature lands."""

from typing import Annotated, Never
from uuid import UUID

import jsonpatch
from fastapi import APIRouter, Depends, Form, HTTPException, Response, UploadFile
from fastapi.security import APIKeyCookie
from sqlalchemy import select as query

from app.core.errors import ErrorResponse
from app.core.security import DB, Identity, Owner
from app.models import ApiSpec, CaseRevision, Dataset, KBDocument, Selection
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
session = APIKeyCookie(name="aitp_session", auto_error=False)
private = APIRouter(dependencies=[Depends(session)], responses={401: {"model": ErrorResponse}})
implemented = APIRouter(responses={401: {"model": ErrorResponse}})


def unavailable() -> Never:
    raise HTTPException(501, "Not Implemented")


@private.get("/system/stats")
async def stats() -> p.Stats:
    unavailable()


@private.get("/runs/{id}/heals")
async def heals(id: int) -> list[r.Heal]:
    unavailable()


@implemented.post("/cases/confirm")
async def confirm(body: p.CaseIds, owner: Identity, db: DB) -> list[p.Case]:
    return await casegen.confirm(db, owner, body.case_ids)


@implemented.put("/cases/{id}")
async def update_case(id: int, body: p.CaseUpdate, owner: Identity, db: DB) -> p.Case:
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
async def revisions(id: int, owner: Identity, db: DB) -> list[p.Revision]:
    await owned(db, owner, id)
    return list(
        await db.scalars(query(CaseRevision).filter_by(case_id=id).order_by(CaseRevision.version.desc()))
    )


@implemented.post("/projects/{pid}/cases/generate")
async def generate_cases(pid: int, body: p.GenerateCases, owner: Owner, db: DB) -> p.GeneratedCases:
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
async def generate_dataset(id: int, body: p.GenerateDataset, owner: Identity, db: DB) -> p.GeneratedDataset:
    return await datagen.generate(db, owner, id, body)


@implemented.get("/cases/{id}/datasets")
async def datasets(id: int, owner: Identity, db: DB) -> list[p.Dataset]:
    await owned(db, owner, id)
    return list(await db.scalars(query(Dataset).filter_by(case_id=id).order_by(Dataset.id)))


@implemented.put("/datasets/{id}")
async def update_dataset(id: int, body: p.DatasetUpdate, owner: Identity, db: DB) -> p.Dataset:
    item = await db.get(Dataset, id, with_for_update=True)
    if not item:
        raise HTTPException(404, "Unknown dataset")
    await owned(db, owner, item.case_id)
    item.rows = body.model_dump()["rows"]
    await db.commit()
    return item


@implemented.post("/projects/{pid}/selections")
async def select(pid: int, body: p.SelectCases, owner: Owner, db: DB) -> p.Selection:
    return await regression.create(db, owner.project_id, body)


@implemented.get("/selections/{id}")
async def selection(id: int, owner: Identity, db: DB) -> p.Selection:
    return await regression.owned(db, Selection, id, owner.project_id)


@private.post("/heals/{id}/apply")
async def apply_heal(id: int) -> r.Heal:
    unavailable()


@private.post("/heals/{id}/reject")
async def reject_heal(id: int) -> r.Heal:
    unavailable()


@private.get("/runs/{id}/analysis")
async def analysis(id: int) -> r.Analysis:
    unavailable()


@private.post("/runs/{id}/analysis")
async def reanalyze(id: int) -> r.Reanalysis:
    unavailable()


@private.post("/runs/{id}/analysis/clusters/{cid}/to-kb")
async def to_kb(id: int, cid: str, body: r.WriteInsight | None = None) -> r.Insight:
    unavailable()


markdown = {
    200: {
        "content": {"text/markdown": {"schema": {"type": "string"}}},
        "headers": {"Content-Disposition": {"schema": {"type": "string", "example": "attachment"}}},
    }
}


@private.get("/runs/{id}/report")
async def report(id: int) -> r.RunReport:
    unavailable()


@private.get("/runs/{id}/report.md", response_class=Response, responses=markdown)
async def download_report(id: int) -> Response:
    unavailable()


@router.get("/public/reports/{token}.md", response_class=Response, responses=markdown)
async def download_public_report(token: UUID) -> Response:
    unavailable()


@router.get("/public/reports/{token}")
async def public_report(token: UUID) -> r.RunReport:
    unavailable()


router.include_router(private)
router.include_router(implemented)
