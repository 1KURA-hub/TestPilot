from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select

from app.api.v1.ci import lock_project
from app.api.v1.projects import standard
from app.core.security import DB, Owner
from app.models import Flakiness, RunResult, TestRun

router = APIRouter(prefix="/projects/{pid}/flaky")


class Key(BaseModel):
    test_key: str


class Item(Key):
    title: str
    sample_size: int
    flip_rate: float
    retry_pass_rate: float
    score: float
    quarantined: bool
    source: str | None
    consecutive_passes: int
    recent: list[dict] = []


@router.get("")
async def overview(owner: Owner, db: DB) -> list[Item]:
    items = list(
        await db.scalars(
            select(Flakiness)
            .filter_by(project_id=owner.project_id)
            .order_by(Flakiness.quarantined.desc(), Flakiness.score.desc(), Flakiness.id)
        )
    )
    rank = func.row_number().over(partition_by=RunResult.test_key, order_by=RunResult.id.desc())
    sub = (
        select(
            RunResult.test_key,
            RunResult.status,
            RunResult.retry_count,
            RunResult.created_at,
            rank.label("rn"),
        )
        .join(TestRun)
        .where(TestRun.project_id == owner.project_id)
        .subquery()
    )
    recent = {}
    for row in await db.execute(select(sub).where(sub.c.rn <= 10).order_by(sub.c.rn)):
        recent.setdefault(row.test_key, []).append(
            dict(status=row.status, retry_count=row.retry_count, created_at=row.created_at)
        )
    for f in items:
        f.recent = recent.get(f.test_key, [])
    return items


async def toggle(db, owner, key, value):
    standard(owner)
    await lock_project(db, owner.project_id)
    item = await db.scalar(select(Flakiness).filter_by(project_id=owner.project_id, test_key=key))
    if not item:
        raise HTTPException(404, "Unknown test identity")
    item.quarantined = value
    item.source = "manual" if value else None
    item.consecutive_passes = 0
    if not value:
        item.reset_after = (
            await db.scalar(
                select(func.max(RunResult.id))
                .join(TestRun)
                .where(RunResult.test_key == key, TestRun.project_id == owner.project_id)
            )
            or 0
        )
        item.sample_size = item.flip_rate = item.retry_pass_rate = item.score = 0
    await db.commit()
    return item


@router.post("/quarantine")
async def quarantine(body: Key, owner: Owner, db: DB) -> Item:
    return await toggle(db, owner, body.test_key, True)


@router.post("/release")
async def release(body: Key, owner: Owner, db: DB) -> Item:
    return await toggle(db, owner, body.test_key, False)
