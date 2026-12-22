import secrets
from uuid import uuid4
from datetime import datetime, timedelta, timezone
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, Response
from fastapi.security import APIKeyCookie
from sqlalchemy import func, insert, literal, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import ratelimit
from app.core.environments import default_env
from app.models import Suite
from app.core.config import settings
from app.core.db import get_session
from app.core.redis import redis
from app.models import (
    ApiSpec,
    CaseRevision,
    Dataset,
    FailureAnalysis,
    HealRecord,
    KBChunk,
    KBDocument,
    Project,
    RunResult,
    Selection,
    TestCase,
    TestRun,
    User,
)
from app.schemas.platform import Guest
from seeds.minimal import project_settings

DB = Annotated[AsyncSession, Depends(get_session)]
cookie = APIKeyCookie(name="aitp_session", auto_error=False)


async def signing_key():
    if settings.jwt_secret:
        return settings.jwt_secret
    await redis.set("aitp:dev:jwt", secrets.token_hex(32), nx=True)
    return await redis.get("aitp:dev:jwt")


def require_auth(who: Guest):
    if who.readonly:
        raise HTTPException(401, "Login required")


async def current(
    request: Request,
    response: Response,
    db: DB,
    token: Annotated[str | None, Depends(cookie)],
) -> Guest:
    if token:
        try:
            payload = jwt.decode(
                token, await signing_key(), algorithms=["HS256"], options={"require": ["exp", "sub"]}
            )
            uid = int(payload["sub"])
        except (jwt.InvalidTokenError, ValueError, TypeError):
            uid = None
        if uid is not None:
            user = await db.get(User, uid)
            if user and not user.is_guest:
                stmt = select(Project).filter_by(owner_id=uid, is_template=False)
                if payload.get("pid"):
                    stmt = stmt.filter_by(id=payload["pid"])
                project = await db.scalar(stmt.order_by(Project.id))
                ratelimit.peer.set(ratelimit.client_id(request))
                return guest_info(user, project, readonly=False)

    if settings.public_readonly_project_id and request.method in ("GET", "HEAD"):
        project = await db.get(Project, settings.public_readonly_project_id)
        if project and not project.is_template:
            if token:
                response.delete_cookie("aitp_session", path="/", httponly=True, samesite="lax")
            ratelimit.peer.set(ratelimit.client_id(request))
            return Guest(
                user={"id": 0, "username": "readonly_visitor", "is_guest": False},
                project_id=project.id,
                sandbox_id=None,
                settings=None,
                expires_at=None,
                readonly=True,
            )

    headers = (
        {"Set-Cookie": "aitp_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"}
        if token
        else None
    )
    raise HTTPException(401, "Login required", headers=headers)


Identity = Annotated[Guest, Depends(current)]


async def owned(pid: int, guest: Identity):
    if guest.project_id != pid:
        raise HTTPException(403, "Project access denied")
    return guest


Owner = Annotated[Guest, Depends(owned)]


async def sandbox_only(who: Identity):
    raise HTTPException(410, "DSL sandbox retired; use Git tests and repository regressions")


async def sandbox_owner(pid: int, who: Annotated[Guest, Depends(sandbox_only)]):
    return await owned(pid, who)


Sandbox = Annotated[Guest, Depends(sandbox_only)]
SandboxOwner = Annotated[Guest, Depends(sandbox_owner)]


def guest_info(user, project, *, readonly: bool = False):
    return Guest(
        user={"id": user.id, "username": user.username, "is_guest": user.is_guest},
        project_id=project.id if project else None,
        sandbox_id=None if readonly else (project.sandbox_id if project else None),
        settings=None if readonly else (project.settings if project else None),
        expires_at=user.expires_at,
        readonly=readonly,
    )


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
    specs = {}
    for spec in await ids(ApiSpec, project_id=source):
        specs[spec] = await copy_row(db, ApiSpec, spec, project_id=pid)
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

    project = await db.get(Project, pid)
    env = default_env(project)
    db.add(env)
    await db.flush()
    for suite in await db.scalars(select(Suite).filter_by(project_id=source)):
        db.add(
            Suite(
                project_id=pid,
                name=suite.name,
                case_ids=[mapping[c] for c in suite.case_ids],
                environment_id=env.id,
                enabled=False,
                schedule_tz=suite.schedule_tz,
            )
        )
    history = (
        select(TestRun)
        .filter_by(project_id=source)
        .where(
            TestRun.trigger.not_in(["ci", "schedule"]),
            (TestRun.status == "passed")
            | ((TestRun.trigger == "regression") & (TestRun.status == "failed")),
        )
        .order_by(TestRun.id)
    )
    for run in await db.scalars(history):
        selection_id = None
        if run.selection_id is not None:
            group = await db.get(Selection, run.selection_id)
            items = [dict(item, case_id=mapping[item["case_id"]]) for item in group.items]
            selection_id = await copy_row(
                db,
                Selection,
                group.id,
                project_id=pid,
                items=items,
                base_spec_id=specs[group.base_spec_id],
                head_spec_id=specs[group.head_spec_id],
            )
        rid = await copy_row(
            db,
            TestRun,
            run.id,
            project_id=pid,
            report_token=uuid4(),
            selection_id=selection_id,
            environment_id=env.id,
            suite_id=None,
            request_key=None,
            case_ids=[mapping[c] for c in run.case_ids],
        )
        results = {}
        for result in await db.scalars(
            select(RunResult).filter_by(run_id=run.id).order_by(RunResult.id)
        ):
            results[result.id] = await copy_row(
                db,
                RunResult,
                result.id,
                run_id=rid,
                test_key=f"case:{mapping[result.case_id]}:env:{env.id}:row:{result.data_row!r}",
                case_id=mapping[result.case_id],
            )
        for record in await db.scalars(
            select(HealRecord).filter_by(run_id=run.id).order_by(HealRecord.id)
        ):
            await copy_row(
                db,
                HealRecord,
                record.id,
                run_id=rid,
                case_id=mapping[record.case_id],
                run_result_id=results[record.run_result_id],
            )
        analysis = await db.scalar(select(FailureAnalysis).filter_by(run_id=run.id))
        if analysis:
            for cluster in analysis.clusters:
                cluster["root_result_id"] = results[cluster["root_result_id"]]
                for key in ("result_ids", "downstream_result_ids"):
                    cluster[key] = [results[i] for i in cluster[key]]
                for hit in cluster["related_chunks"]:
                    hit["chunk_id"] = chunks[hit["chunk_id"]]
                cluster["kb_doc_id"] = None
            await copy_row(db, FailureAnalysis, analysis.id, run_id=rid, clusters=analysis.clusters)


async def create_guest(db: DB, request: Request, response: Response):
    ip = ratelimit.client_id(request)
    now = datetime.now(timezone.utc)
    await db.execute(text("SELECT pg_advisory_xact_lock(21002)"))
    active = await db.scalar(
        select(func.count()).select_from(User).where(User.is_guest, User.expires_at > func.now())
    )
    if active >= settings.online_guest_limit:
        raise ratelimit.exhausted("Guest limit reached", 60)
    template = await db.scalar(select(Project).where(Project.is_template).order_by(Project.id))
    if not template:
        raise HTTPException(503, "Template missing, run make seed")
    await ratelimit.admit_guest(ip)
    sbx = secrets.token_hex(6)
    user = User(username=f"guest_{sbx}", is_guest=True, expires_at=now + timedelta(days=1))
    db.add(user)
    await db.flush()
    project = Project(owner_id=user.id, name="游客沙箱", sandbox_id=sbx, settings=project_settings(sbx))
    db.add(project)
    await db.flush()
    await clone(db, template.id, project.id)
    token = jwt.encode(
        {"sub": str(user.id), "is_guest": True, "exp": user.expires_at},
        await signing_key(),
        algorithm="HS256",
    )
    await redis.set(f"rl:peer:{user.id}", ip, ex=86400)
    await db.commit()
    response.set_cookie("aitp_session", token, max_age=86400, httponly=True, samesite="lax", path="/")
    return guest_info(user, project)
