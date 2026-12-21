from datetime import datetime, timedelta, timezone
from typing import Annotated
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.v1.projects import Named, require_ci_token
from app.core.security import DB, SandboxOwner
from app.models import Suite, TestRun
from app.schemas.runs import Gate

router = APIRouter()
RunProject = Annotated[int, Depends(require_ci_token("ci:run"))]


def next_time(expr, tz):
    try:
        zone = ZoneInfo(tz)
        if not expr:
            return None
        if len(expr.split()) != 5 or not croniter.is_valid(expr):
            raise ValueError()
        cursor = croniter(expr, datetime.now(zone))
        # Minute offsets bound the shortest interval even for sparse weekly schedules.
        minutes = cursor.expanded[0]
        if (
            minutes == ["*"]
            or any(b - a < 15 for a, b in zip(minutes, minutes[1:]))
            or (
                60 - minutes[-1] + minutes[0] < 15
                and (
                    cursor.expanded[1] == ["*"]
                    or any((hour + 1) % 24 in cursor.expanded[1] for hour in cursor.expanded[1])
                )
            )
        ):
            raise ValueError()
        first = cursor.get_next(datetime)
        if cursor.get_next(datetime) - first < timedelta(minutes=15):
            raise ValueError()
        return first.astimezone(timezone.utc)
    except (ValueError, KeyError, TypeError, ZoneInfoNotFoundError):
        raise HTTPException(422, "Invalid timezone or schedule (minimum 15 minutes)")


class SuiteInput(Named):
    case_ids: list[int] = Field(min_length=1, max_length=200)
    environment_id: int
    schedule_cron: str | None = Field(default=None, max_length=100)
    schedule_tz: str = "Asia/Shanghai"
    enabled: bool = True


class SuiteView(SuiteInput):
    id: int
    next_run_at: datetime | None


@router.get("/projects/{pid}/suites")
async def suites(owner: SandboxOwner, db: DB) -> list[SuiteView]:
    return list(await db.scalars(select(Suite).filter_by(project_id=owner.project_id)))


class Status(BaseModel):
    run_id: int
    status: str
    stats: dict[str, int] | None
    gate: Gate
    report_url: str


def status(run):
    stats = run.stats or {}
    fail = (
        run.status == "error"
        or not stats.get("total")
        or stats.get("failed", 0) > stats.get("quarantined_failed", 0)
    )
    return Status(
        run_id=run.id,
        status=run.status,
        stats=run.stats,
        gate={"should_fail": fail},
        report_url=f"/r/{run.report_token}",
    )


@router.get("/ci/runs/{id}")
async def poll(pid: RunProject, id: int, db: DB) -> Status:
    run = await db.scalar(select(TestRun).filter_by(id=id, project_id=pid, trigger="ci"))
    if not run or not run.request_key:
        raise HTTPException(404, "Unknown CI suite run")
    return status(run)
