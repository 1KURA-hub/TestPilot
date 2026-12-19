"""D1 route declarations. Replace individual stubs as each feature lands."""

from typing import Annotated, Never
from uuid import UUID

from fastapi import APIRouter, Depends, Form, Header, HTTPException, Response, UploadFile
from fastapi.security import APIKeyCookie

from app.core.errors import ErrorResponse
from app.schemas import platform as p
from app.schemas import runs as r

router = APIRouter(responses={
    422: {"model": ErrorResponse},
    501: {"model": ErrorResponse},
    429: {"model": ErrorResponse, "headers": {
        name: {"schema": {"type": "integer"}}
        for name in ("Retry-After", "X-RateLimit-Remaining")
    }},
})
session = APIKeyCookie(name="aitp_session", auto_error=False)
private = APIRouter(dependencies=[Depends(session)], responses={401: {"model": ErrorResponse}})


def unavailable() -> Never:
    raise HTTPException(501, "Not Implemented")


@router.post("/auth/guest", responses={200: {"headers": {
    "Set-Cookie": {"description": "aitp_session (HttpOnly)", "schema": {"type": "string"}}
}}})
async def guest() -> p.Guest:
    unavailable()


@private.get("/me")
async def me() -> p.Me:
    unavailable()


@private.get("/system/stats")
async def stats() -> p.Stats:
    unavailable()


@private.get("/projects/{pid}/target/faults")
async def get_faults(pid: int) -> p.Faults:
    unavailable()


@private.put("/projects/{pid}/target/faults")
async def set_faults(pid: int, body: p.Faults) -> p.Faults:
    unavailable()


@private.post("/projects/{pid}/target/reset", status_code=204)
async def reset(pid: int) -> Response:
    unavailable()


@private.post("/projects/{pid}/runs", status_code=202)
async def start_run(pid: int, body: r.RunCases | r.RunSelection) -> r.Accepted:
    unavailable()


@private.get("/projects/{pid}/runs")
async def runs(pid: int) -> list[r.Run]:
    unavailable()


@private.get("/runs/{id}")
async def run(id: int) -> r.Run:
    unavailable()


@private.get("/runs/{id}/events", response_class=Response, responses={200: {
    "content": {"text/event-stream": {"schema": {"type": "string"}}},
    "headers": {"X-Accel-Buffering": {"schema": {"type": "string", "const": "no"}}},
}})
async def events(
    id: int, last_event_id: Annotated[str | None, Header(alias="Last-Event-ID")] = None
) -> Response:
    unavailable()


@private.get("/runs/{id}/results")
async def results(id: int) -> list[r.Result]:
    unavailable()


@private.get("/runs/{id}/results/{rid}")
async def result(id: int, rid: int) -> r.ResultDetail:
    unavailable()


@private.get("/runs/{id}/heals")
async def heals(id: int) -> list[r.Heal]:
    unavailable()


@private.get("/projects/{pid}/cases")
async def cases(pid: int, status: p.CaseStatus | None = None, case_type: p.CaseType | None = None,
                category: p.Category | None = None) -> list[p.Case]:
    unavailable()


@private.post("/cases/confirm")
async def confirm(body: p.CaseIds) -> list[p.Case]:
    unavailable()


@private.get("/cases/{id}")
async def case(id: int) -> p.Case:
    unavailable()


@private.put("/cases/{id}")
async def update_case(id: int, body: p.CaseUpdate) -> p.Case:
    unavailable()


@private.get("/cases/{id}/revisions")
async def revisions(id: int) -> list[p.Revision]:
    unavailable()


@private.post("/projects/{pid}/cases/generate")
async def generate_cases(pid: int, body: p.GenerateCases) -> p.GeneratedCases:
    unavailable()


@private.post("/projects/{pid}/kb/documents")
async def upload(pid: int, file: UploadFile, doc_type: Annotated[p.DocType, Form()]) -> p.UploadResult:
    unavailable()


@private.get("/projects/{pid}/kb/documents")
async def documents(pid: int) -> list[p.Document]:
    unavailable()


@private.delete("/kb/documents/{id}", status_code=204)
async def delete_document(id: int) -> Response:
    unavailable()


@private.post("/projects/{pid}/kb/search")
async def search(pid: int, body: p.Search) -> list[p.SearchHit]:
    unavailable()


@private.post("/projects/{pid}/specs/import")
async def import_spec(pid: int, body: p.LiveSpec | p.RawSpec) -> p.ImportedSpec:
    unavailable()


@private.get("/projects/{pid}/specs")
async def specs(pid: int) -> list[p.Spec]:
    unavailable()


@private.post("/cases/{id}/datasets/generate")
async def generate_dataset(id: int, body: p.GenerateDataset) -> p.GeneratedDataset:
    unavailable()


@private.get("/cases/{id}/datasets")
async def datasets(id: int) -> list[p.Dataset]:
    unavailable()


@private.put("/datasets/{id}")
async def update_dataset(id: int, body: p.DatasetUpdate) -> p.Dataset:
    unavailable()


@private.post("/projects/{pid}/selections")
async def select(pid: int, body: p.SelectCases) -> p.Selection:
    unavailable()


@private.get("/selections/{id}")
async def selection(id: int) -> p.Selection:
    unavailable()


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


markdown = {200: {
    "content": {"text/markdown": {"schema": {"type": "string"}}},
    "headers": {"Content-Disposition": {"schema": {"type": "string", "example": "attachment"}}},
}}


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
