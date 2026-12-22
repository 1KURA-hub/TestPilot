import asyncio
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from urllib.parse import urlsplit

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, model_validator
from seeds.minimal import project_settings
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from app.core.config import settings
from app.core.environments import checked_url, default_env, encrypt, public_host
from app.core.ratelimit import client_id, exhausted
from app.core.redis import redis
from app.core.security import DB, Identity, Owner, guest_info, require_auth, signing_key
from app.models import ApiToken, Environment, Project, Repository, Suite, User
from app.schemas.platform import Guest

router = APIRouter()
Name = Annotated[str, Field(min_length=1, max_length=100, pattern=r"\S")]
Scope = Literal["ci:report", "ci:repair", "ci:run", "ci:sync", "ci:generate", "ci:publish"]
bearer = HTTPBearer(auto_error=False)


class Named(BaseModel):
    name: Name


class NewProject(Named):
    from_template: bool = False


class ProjectView(Named):
    id: int
    sandbox_id: str


class Login(BaseModel):
    username: Name
    password: str = Field(min_length=1, max_length=256)


def hash_password(password, salt=None):
    salt = salt or secrets.token_hex(16)
    return (
        salt + ":" + hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600000).hex()
    )


async def save(db):
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(409, "Name or resource already in use")


def standard(who):
    if who.user.is_guest:
        raise HTTPException(403, "guest_forbidden")


async def mine(db, model, id, who):
    obj = await db.get(model, id)
    if not obj or obj.project_id != who.project_id:
        raise HTTPException(404, "Unknown resource")
    return obj


async def session(response, user, project):
    token = jwt.encode(
        dict(
            sub=str(user.id),
            pid=project.id if project else None,
            is_guest=False,
            exp=datetime.now(timezone.utc) + timedelta(days=1),
        ),
        await signing_key(),
        algorithm="HS256",
    )
    response.set_cookie(
        "aitp_session",
        token,
        max_age=86400,
        httponly=True,
        samesite="lax",
        secure=settings.public_base_url.startswith("https://"),
    )
    return guest_info(user, project)


async def limit(key, n):
    count = await redis.incr(key)
    if count == 1:
        await redis.expire(key, 60)
    if count > n:
        raise exhausted("Rate limit exceeded", await redis.ttl(key))


@router.post("/auth/login")
async def login(body: Login, db: DB, request: Request, response: Response) -> Guest:
    await limit("login:" + client_id(request), 5)
    user = await db.scalar(select(User).filter_by(username=body.username, is_guest=False))
    stored = user.password_hash if user else None
    computed = await asyncio.to_thread(
        hash_password, body.password, stored.split(":")[0] if stored else None
    )
    if not stored or not hmac.compare_digest(computed, stored):
        raise HTTPException(401, "Invalid credentials")
    project = await db.scalar(
        select(Project).filter_by(owner_id=user.id, is_template=False).order_by(Project.id)
    )
    return await session(response, user, project)


@router.post("/auth/logout")
async def logout():
    response = Response(status_code=204)
    response.delete_cookie("aitp_session")
    return response


@router.get("/projects")
async def projects(who: Identity, db: DB) -> list[ProjectView]:
    if who.readonly:
        project = await db.get(Project, who.project_id) if who.project_id else None
        if project and not project.is_template:
            return [ProjectView(id=project.id, name=project.name, sandbox_id="readonly")]
        return []
    return list(
        await db.scalars(
            select(Project).filter_by(owner_id=who.user.id, is_template=False).order_by(Project.id)
        )
    )


@router.post("/projects")
async def create_project(body: NewProject, who: Identity, db: DB, response: Response) -> Guest:
    standard(who)
    if body.from_template:
        raise HTTPException(403, "Templates are reserved for guest sandboxes")
    sbx = secrets.token_hex(6)
    project = Project(
        owner_id=who.user.id, name=body.name, sandbox_id=sbx, settings=project_settings(sbx)
    )
    db.add(project)
    await db.flush()
    db.add(default_env(project))
    await save(db)
    return await session(response, await db.get(User, who.user.id), project)


@router.patch("/projects/{pid}")
async def rename(owner: Owner, body: Named, db: DB) -> ProjectView:
    standard(owner)
    project = await db.get(Project, owner.project_id)
    project.name = body.name
    await save(db)
    return project


@router.post("/projects/{pid}/select")
async def switch(pid: int, who: Identity, db: DB, response: Response) -> Guest:
    standard(who)
    project = await db.scalar(select(Project).filter_by(id=pid, owner_id=who.user.id, is_template=False))
    if not project:
        raise HTTPException(403, "Project access denied")
    return await session(response, await db.get(User, who.user.id), project)


class Variable(BaseModel):
    key: str = Field(pattern="^[a-zA-Z_][a-zA-Z0-9_]{0,63}$")
    value: str = Field(max_length=4096)
    secret: bool = False


class EnvInput(Named):
    base_url: str
    allowed_hosts: list[str] = Field(default_factory=list, max_length=16)
    variables: list[Variable] = Field(default_factory=list, max_length=64)
    is_default: bool = False


class EnvView(EnvInput):
    id: int


class EnvPatch(BaseModel):
    name: Name | None = None
    base_url: str | None = None
    allowed_hosts: list[str] | None = None
    variables: list[Variable] | None = None
    is_default: bool | None = None


def view(env):
    return EnvView(
        id=env.id,
        name=env.name,
        base_url=env.base_url,
        allowed_hosts=env.allowed_hosts,
        is_default=env.is_default,
        variables=[dict(v, value="******") if v["secret"] else v for v in env.variables],
    )


@router.get("/projects/{pid}/environments")
async def environments(owner: Owner, db: DB) -> list[EnvView]:
    require_auth(owner)
    return [
        view(e) for e in await db.scalars(select(Environment).filter_by(project_id=owner.project_id))
    ]


async def store_env(db, who, body, env):
    base = body.base_url.rstrip("/")
    if base != who.settings.internal_target_base:
        await checked_url(base)
    host = urlsplit(base).hostname
    for h in body.allowed_hosts:
        if h != host:
            await public_host(h)
    if env.is_default and not body.is_default:
        raise HTTPException(409, "Select another default first")
    if body.is_default:
        await db.execute(
            update(Environment)
            .filter_by(project_id=who.project_id, is_default=True)
            .values(is_default=False)
        )
    old = {v["key"]: v["value"] for v in env.variables if v["secret"]}
    variables = []
    seen = {"target_base"}
    for v in body.variables:
        if v.key in seen:
            raise HTTPException(422, "Duplicate or reserved variable")
        seen.add(v.key)
        if v.secret and v.value == "******":
            if v.key not in old:
                raise HTTPException(422, "Missing secret")
            value = old[v.key]
        else:
            value = encrypt(v.value) if v.secret else v.value
        variables.append(dict(v.model_dump(), value=value))
    env.name, env.variables, env.is_default = body.name, variables, body.is_default
    env.base_url, env.allowed_hosts = base, sorted(set(body.allowed_hosts + [host]))
    db.add(env)
    await save(db)
    return view(env)


@router.post("/projects/{pid}/environments")
async def create_env(owner: Owner, db: DB, body: EnvInput) -> EnvView:
    standard(owner)
    return await store_env(db, owner, body, Environment(project_id=owner.project_id, variables=[]))


@router.patch("/environments/{id}")
async def patch_env(id: int, who: Identity, db: DB, body: EnvPatch) -> EnvView:
    standard(who)
    env = await editable_env(db, id, who)
    merged = view(env).model_dump()
    merged.update(body.model_dump(exclude_none=True))
    try:
        parsed = EnvInput(**merged)
    except ValueError:
        raise HTTPException(422, "Invalid environment")
    if parsed.base_url.rstrip("/") != env.base_url and any(
        v.secret and v.value == "******" for v in parsed.variables
    ):
        raise HTTPException(422, "Re-enter secrets when changing the destination")
    return await store_env(db, who, parsed, env)


async def editable_env(db, id, who):
    env = await db.scalar(
        select(Environment).filter_by(id=id, project_id=who.project_id).with_for_update()
    )
    if not env:
        raise HTTPException(404, "Unknown environment")
    from app.models import TestRun

    busy = await db.scalar(
        select(TestRun.id).where(TestRun.environment_id == id, TestRun.status.in_(["queued", "running"]))
    )
    if busy:
        raise HTTPException(409, "Environment has active runs")
    return env


@router.delete("/environments/{id}")
async def delete_env(id: int, who: Identity, db: DB):
    standard(who)
    env = await editable_env(db, id, who)
    if env.is_default or await db.scalar(select(Suite.id).filter_by(environment_id=id)):
        raise HTTPException(409, "Environment in use")
    await db.delete(env)
    await save(db)
    return Response(status_code=204)


class TokenInput(Named):
    scopes: list[Scope] = Field(min_length=1, max_length=3)
    expires_in_days: int | None = Field(default=None, ge=1, le=365)
    repository_id: int | None = Field(None, gt=0, le=2**63 - 1)

    @model_validator(mode="after")
    def repository_scope(self):
        if {"ci:sync", "ci:generate", "ci:publish"}.intersection(self.scopes) or self.repository_id is not None:
            if self.scopes not in (["ci:sync"], ["ci:generate"], ["ci:publish"]) or self.repository_id is None:
                raise ValueError("ci:sync, ci:generate or ci:publish requires a dedicated repository token")
        return self


class TokenView(Named):
    id: int
    repository_id: int | None
    scopes: list[Scope]
    prefix: str
    expires_at: datetime | None
    revoked_at: datetime | None
    last_used_at: datetime | None


class Issued(BaseModel):
    id: int
    token: str


@router.get("/projects/{pid}/tokens")
async def tokens(owner: Owner, db: DB) -> list[TokenView]:
    require_auth(owner)
    standard(owner)
    return list(await db.scalars(select(ApiToken).filter_by(project_id=owner.project_id)))


@router.post("/projects/{pid}/tokens")
async def issue(owner: Owner, db: DB, body: TokenInput) -> Issued:
    standard(owner)
    if body.repository_id is not None:
        await active_repository(db, owner.project_id, body.repository_id, lock=True)
    raw = "aitp_" + secrets.token_urlsafe(32)
    token = ApiToken(
        project_id=owner.project_id,
        repository_id=body.repository_id,
        name=body.name,
        prefix=raw[:12],
        scopes=body.scopes,
        token_hash=hashlib.sha256(raw.encode()).hexdigest(),
        expires_at=datetime.now(timezone.utc) + timedelta(days=body.expires_in_days)
        if body.expires_in_days
        else None,
    )
    db.add(token)
    await save(db)
    return Issued(id=token.id, token=raw)


@router.delete("/tokens/{id}")
async def revoke(id: int, who: Identity, db: DB):
    standard(who)
    token = await mine(db, ApiToken, id, who)
    token.revoked_at = datetime.now(timezone.utc)
    await save(db)
    return Response(status_code=204)


async def active_repository(db, pid, rid, *, lock=False):
    query = select(Repository).filter_by(id=rid, project_id=pid, unbound_at=None)
    repo = await db.scalar(query.with_for_update() if lock else query)
    if not repo:
        raise HTTPException(404, "Unknown repository")
    return repo


def require_ci_credential(scope):
    async def check(db: DB, auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
        digest = hashlib.sha256(auth.credentials.encode()).hexdigest() if auth else ""
        token = await db.scalar(select(ApiToken).filter_by(token_hash=digest))
        now = datetime.now(timezone.utc)
        if not token or token.revoked_at or (token.expires_at and token.expires_at <= now):
            raise HTTPException(401, "Invalid CI token")
        if scope not in token.scopes:
            raise HTTPException(403, "Missing scope")
        await limit(f"ci:{token.id}", settings.ci_token_rate_per_min)
        token.last_used_at = now
        await db.commit()
        return token

    return check


def require_ci_token(scope):
    async def project(token: Annotated[ApiToken, Depends(require_ci_credential(scope))]):
        return token.project_id

    return project
