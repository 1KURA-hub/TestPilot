import secrets
from uuid import uuid4
from datetime import UTC, datetime, timedelta
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, Response
from fastapi.security import APIKeyCookie
from sqlalchemy import func, insert, literal, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_session
from app.core.redis import redis
from app.models import ApiSpec, CaseRevision, Dataset, KBChunk, KBDocument, Project, TestCase, User, TestRun, RunResult
from app.schemas.platform import Guest
from seeds.minimal import project_settings

DB = Annotated[AsyncSession, Depends(get_session)]
cookie = APIKeyCookie(name="aitp_session", auto_error=False)


async def signing_key():
    if settings.jwt_secret:
        return settings.jwt_secret
    await redis.set("aitp:dev:jwt", secrets.token_hex(32), nx=True)
    return await redis.get("aitp:dev:jwt")


async def current(db: DB, token: Annotated[str | None, Depends(cookie)]) -> Guest:
    denied = HTTPException(401, "Invalid or expired session")
    if not token:
        raise denied
    try:
        payload = jwt.decode(token, await signing_key(), algorithms=["HS256"],
                             options={"require": ["exp", "sub"]})
        uid = int(payload["sub"])
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise denied
    row = (await db.execute(select(User, Project).join(Project, Project.owner_id == User.id)
                            .where(User.id == uid, User.is_guest, User.expires_at > func.now(),
                                   Project.is_template.is_(False)))).first()
    if not row:
        raise denied
    return guest_info(*row)


Identity = Annotated[Guest, Depends(current)]


async def owned(pid: int, guest: Identity):
    if guest.project_id != pid:
        raise HTTPException(403, "Project access denied")
    return guest


Owner = Annotated[Guest, Depends(owned)]


def guest_info(user, project):
    return Guest(user={"id": user.id, "username": user.username, "is_guest": user.is_guest}, project_id=project.id, sandbox_id=project.sandbox_id,
                 settings=project.settings, expires_at=user.expires_at)


async def copy_row(db, model, source_id, **updates):
    table = model.__table__
    cols = [c for c in table.c if c.name not in ("id", "created_at")]
    values = [literal(updates[c.name], type_=c.type) if c.name in updates else c for c in cols]
    stmt = insert(table).from_select(cols, select(*values).where(table.c.id == source_id))
    return await db.scalar(stmt.returning(table.c.id))


async def clone(db, source, pid):
    async def ids(model, **where):
        return await db.scalars(select(model.id).filter_by(**where).order_by(model.id))

    chunks = {}
    for doc in await ids(KBDocument, project_id=source):
        new_doc = await copy_row(db, KBDocument, doc, project_id=pid)
        for chunk in await ids(KBChunk, document_id=doc):
            chunks[chunk] = await copy_row(db, KBChunk, chunk, project_id=pid, document_id=new_doc)
    for spec in await ids(ApiSpec, project_id=source):
        await copy_row(db, ApiSpec, spec, project_id=pid)
    mapping = {}
    for case in await ids(TestCase, project_id=source):
        citations = await db.scalar(select(TestCase.citations).filter_by(id=case))
        for citation in citations:
            citation["chunk_id"] = chunks[citation["chunk_id"]]
        new_case = await copy_row(db, TestCase, case, project_id=pid, citations=citations)
        mapping[case] = new_case
        for child in (Dataset, CaseRevision):
            for item in await ids(child, case_id=case):
                await copy_row(db, child, item, case_id=new_case)

    for run in await db.scalars(select(TestRun).filter_by(project_id=source,status="passed")):
        rid = await copy_row(db, TestRun, run.id, project_id=pid, report_token=uuid4(),
                             case_ids=[mapping[c] for c in run.case_ids])
        for result in await db.scalars(select(RunResult).filter_by(run_id=run.id).order_by(RunResult.id)):
            await copy_row(db, RunResult, result.id, run_id=rid, case_id=mapping[result.case_id])


async def create_guest(db: DB, request: Request, response: Response):
    # Nginx appends the actual peer to X-Forwarded-For. Ignore client-supplied prefixes.
    ip = request.headers.get("x-forwarded-for", request.client.host).split(",")[-1].strip()
    now = datetime.now(UTC)
    midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    key = f"rl:guest:{ip}:{now.date()}"
    await db.execute(text("SELECT pg_advisory_xact_lock(21002)"))
    active = await db.scalar(select(func.count()).select_from(User).where(User.is_guest, User.expires_at > func.now()))
    if active >= 200 or int(await redis.get(key) or 0) >= 5:
        retry = 60 if active >= 200 else max(1, int((midnight - now).total_seconds()))
        raise HTTPException(429, "Guest limit reached", headers={
            "Retry-After": str(retry), "X-RateLimit-Remaining": "0",
        })
    template = await db.scalar(select(Project).where(Project.is_template).order_by(Project.id))
    if not template:
        raise HTTPException(503, "Template missing, run make seed")
    sbx = secrets.token_hex(6)
    user = User(username=f"guest_{sbx}", is_guest=True, expires_at=now + timedelta(days=1))
    db.add(user)
    await db.flush()
    project = Project(owner_id=user.id, name="游客沙箱", sandbox_id=sbx, settings=project_settings(sbx))
    db.add(project)
    await db.flush()
    await clone(db, template.id, project.id)
    token = jwt.encode({"sub": str(user.id), "exp": user.expires_at}, await signing_key(), algorithm="HS256")
    async with redis.pipeline() as pipe:
        await pipe.incr(key).expireat(key, midnight).execute()
    await db.commit()
    response.set_cookie("aitp_session", token, max_age=86400, httponly=True, samesite="lax", path="/")
    return guest_info(user, project)
