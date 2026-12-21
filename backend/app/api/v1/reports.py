from uuid import UUID

from fastapi import APIRouter, Response

from app.core.errors import ErrorResponse
from app.core.security import DB, Identity
from app.schemas.runs import RunReport
from app.services.report import build, render

router = APIRouter()
private = APIRouter(responses={401: {"model": ErrorResponse}})
markdown = {
    200: {
        "content": {"text/markdown": {"schema": {"type": "string"}}},
        "headers": {"Content-Disposition": {"schema": {"type": "string", "example": "attachment"}}},
    }
}


def attachment(report: RunReport) -> Response:
    return Response(
        render(report), media_type="text/markdown",
        headers={"Content-Disposition": f'attachment; filename="aitp-report-run-{report.run.id}.md"'},
    )


@private.get("/runs/{id}/report")
async def report(id: int, owner: Identity, db: DB) -> RunReport:
    return await build(db, id, project_id=owner.project_id)


@private.get("/runs/{id}/report.md", response_class=Response, responses=markdown)
async def download_report(id: int, owner: Identity, db: DB) -> Response:
    return attachment(await report(id, owner, db))


@router.get("/public/reports/{token}.md", response_class=Response, responses=markdown)
async def download_public_report(token: UUID, db: DB) -> Response:
    return attachment(await build(db, token))


@router.get("/public/reports/{token}")
async def public_report(token: UUID, db: DB) -> RunReport:
    return await build(db, token)


router.include_router(private)
