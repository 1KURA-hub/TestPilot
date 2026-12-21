import json
import re
from datetime import datetime
from pathlib import PurePosixPath as Path
from typing import Annotated, Literal
from urllib.parse import quote

from aitp_protocol.inspection import Relative
from aitp_protocol.publication import Publication
from aitp_protocol.snapshot import SHA, Closed, Symbol, Upload, digest
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from sqlalchemy import func, select

from app.api.v1.projects import active_repository, require_ci_credential, standard
from app.api.v1.repositories import view
from app.core.security import DB, Identity
from app.models import ApiToken, KBChunk, KBDocument
from app.models.git import Batch, Generation, Note, Snapshot
from app.services import rag

router = APIRouter(prefix="/repositories/{rid}", tags=["engineering"])
ci = APIRouter(tags=["engineering"])


class Progress(Closed):
    id: int
    root: str
    framework: str
    commit_sha: str
    pr_number: int
    status: Literal["pending", "published", "archived", "failed", "stale"]
    received: int
    total: int
    issues: list[str]
    created_at: datetime
    run_number: int
    attempt: int


def progress(s, n):
    return Progress(
        received=n,
        **{k: getattr(s, k) for k in Progress.model_fields if k != "received"},
    )


def order(s):
    return s.run_number, s.attempt


async def batches(db, s):
    return list(await db.scalars(select(Batch).filter_by(snapshot_id=s.id).order_by(Batch.part)))


async def publish(db, s, parts, old):
    symbols = [Symbol.model_validate(item) for b in parts for item in b.items]
    keys = {x.key for x in symbols}
    if len(keys) != len(symbols) or any(set(x.dependencies) - keys for x in symbols):
        s.status = "failed"
        s.issues = [*s.issues, "invalid_graph"]
        return
    prior = {}
    history = set()
    published = [v for v in old if v.status in ("published", "archived")]
    if published:
        # Only read historical test keys, never hydrate old symbol graphs.
        from sqlalchemy import text

        keys_query = text("""SELECT b.snapshot_id, x->>'name', x->>'key', x->>'test_id'
            FROM git_batches b CROSS JOIN LATERAL jsonb_array_elements(b.items) AS x
            WHERE b.snapshot_id = ANY(:ids) AND x->>'kind'='test'""")
        current = {v.id for v in published if v.status == "published"}
        for number, name, key, identity in await db.execute(
            keys_query, {"ids": [v.id for v in published]}
        ):
            history.add(name)
            if number in current:
                prior[key] = identity
        for previous in published:
            previous.status = "archived"
    for b in parts:
        rows = []
        for raw in b.items:
            x = Symbol.model_validate(raw)
            row = dict(raw, key=x.key)
            if x.kind == "test":
                row.update(
                    test_id=prior.get(x.key, digest(f"{s.id}:{x.key}")),
                    needs_review=x.key not in prior and x.name in history,
                )
            rows.append(row)
        b.items = rows
    s.status = "published"


@ci.post("/ci/repositories/{rid}/snapshots")
async def upload(
    rid: int,
    body: Upload,
    db: DB,
    token: Annotated[ApiToken, Depends(require_ci_credential("ci:sync"))],
) -> Progress:
    if token.repository_id != rid:
        raise HTTPException(403, "Wrong binding")
    repo = await active_repository(db, token.project_id, rid, lock=True)
    if (body.github_id, body.workflow, body.branch) != (
        repo.github_id,
        repo.workflow,
        repo.default_branch,
    ):
        raise HTTPException(403, "Unexpected source")
    config = next(
        (x for x in view(repo).roots if x.root == body.root and x.framework == body.framework),
        None,
    )
    if not config:
        raise HTTPException(409, "Inspect this test root first")
    for x in body.items:
        paths = config.case_paths if x.kind == "test" else config.case_paths + config.helper_paths
        if not any(Path(x.path).is_relative_to(p) for p in paths) or not x.path.endswith(
            ".py" if body.framework == "pytest" else (".ts", ".mts", ".cts")
        ):
            raise HTTPException(422, "Outside root configuration")
    fields = body.model_dump(exclude={"github_id", "version", "items", "part"})
    stream = {
        "repository_id": rid,
        "root": body.root,
        "workflow": body.workflow,
        "branch": body.branch,
        "pr_number": body.pr_number,
    }
    old = list(await db.scalars(select(Snapshot).filter_by(**stream)))
    s = next((v for v in old if order(v) == order(body)), None)
    if s and any(getattr(s, k) != v for k, v in fields.items()):
        raise HTTPException(409, "Conflicting metadata")
    if not s:
        s = Snapshot(**fields, repository_id=rid, status="pending")
        db.add(s)
        await db.flush()
    parts = await batches(db, s)
    checksum = digest(
        json.dumps(body.model_dump(exclude=set() if body.changes else {"changes"}), sort_keys=True)
    )
    for b in parts:
        if b.part == body.part:
            if b.digest != checksum:
                raise HTTPException(409, "Conflicting batch")
            return progress(s, len(parts))
    if s.status != "pending" or any(order(x) > order(s) for x in old):
        raise HTTPException(409, "Stale upload")
    if not body.pr_number and repo.inspection:
        latest = repo.inspection
        if order(s) < (latest["run_number"], latest["attempt"]) or (
            s.run_number == latest["run_number"] and s.commit_sha != latest["commit_sha"]
        ):
            raise HTTPException(409, "Older than inspection")
    for x in old:
        if x.run_number == s.run_number and x.commit_sha != s.commit_sha:
            raise HTTPException(409, "Changed SHA on retry")
        if x.status == "pending" and order(x) < order(s):
            x.status = "stale"
    batch = Batch(
        snapshot_id=s.id,
        part=body.part,
        digest=checksum,
        items=[x.model_dump() for x in body.items],
    )
    db.add(batch)
    parts.append(batch)
    if len(parts) == body.total:
        await publish(db, s, parts, old)
    await db.commit()
    if s.status == "failed":
        raise HTTPException(422, "Invalid dependency graph")
    return progress(s, len(parts))


async def binding(rid: int, who: Identity, db: DB):
    standard(who)
    return await active_repository(db, who.project_id, rid)


Repo = Annotated[object, Depends(binding)]


class Filters(Closed):
    root: Relative | None = None
    commit_sha: SHA | None = None
    pr_number: int = Field(0, ge=0, le=2147483647, strict=False)
    framework: Literal["pytest", "playwright"] | None = None
    q: str = Field("", max_length=160)
    kind: str | None = Field(None, max_length=40)
    limit: int = Field(50, ge=1, le=200, strict=False)
    offset: int = Field(0, ge=0, strict=False)


def scope(repo, f):
    stmt = select(Snapshot).filter_by(repository_id=repo.id, pr_number=f.pr_number)
    for k, v in f.model_dump(
        include={"root", "framework", "commit_sha"}, exclude_none=True
    ).items():
        stmt = stmt.filter_by(**{k: v})
    if not f.commit_sha:
        stmt = stmt.filter_by(branch=repo.default_branch, workflow=repo.workflow)
    return stmt.order_by(Snapshot.id.desc())


@router.get("/syncs")
async def syncs(repo: Repo, db: DB, f: Annotated[Filters, Query()]) -> list[Progress]:
    stmt = scope(repo, f).add_columns(
        select(func.count(Batch.id)).where(Batch.snapshot_id == Snapshot.id).scalar_subquery()
    )
    return [progress(s, n) for s, n in await db.execute(stmt.offset(f.offset).limit(f.limit))]


class Entry(Symbol):
    sid: str
    root: str
    framework: str
    commit_sha: str
    pr_number: int
    source_url: str
    test_id: str | None = None
    needs_review: bool = False
    evidence: Literal["static", "collection"] = "static"
    cleanup_status: Literal["unknown", "inferred", "verified", "residue", "failed"] = "unknown"
    dependency_ids: list[str]


def entry(repo, s, item):
    key = item["key"]
    return Entry(
        **{k: v for k, v in item.items() if k != "key"},
        sid=f"{s.id}-{key}",
        root=s.root,
        framework=s.framework,
        commit_sha=s.commit_sha,
        pr_number=s.pr_number,
        source_url=f"https://github.com/{repo.full_name}/blob/{s.commit_sha}/{quote(item['path'])}#L{item['line']}",
        dependency_ids=[f"{s.id}-{k}" for k in item["dependencies"]],
        evidence="collection" if item["collected"] else "static",
        cleanup_status=item["cleanup_check"]["result"]
        if item.get("cleanup_check")
        else "inferred"
        if any(
            re.search("delete|remove|destroy|cleanup|unlink", c, re.IGNORECASE)
            for c in item["cleanup"]
        )
        else "unknown",
    )


class Annotation(Closed):
    id: int
    sid: str
    content: str
    author_id: int
    created_at: datetime
    source: Literal["human"] = "human"


class Material(Closed):
    chunk_id: int
    doc_type: str
    title: str
    snippet: str


class Knowledge(Closed):
    symbols: list[Entry]
    notes: list[Annotation]
    documents: list[Material]


async def lookup(db, repo, f, tests=False):
    stmt = scope(repo, f).where(
        Snapshot.status.in_(["published", "archived"] if f.commit_sha else ["published"])
    )
    snaps = {}
    for s in await db.scalars(stmt):
        snaps.setdefault(s.root, s)
    ids = [s.id for s in snaps.values()]
    notes = []
    docs = []
    if not tests:
        query = select(Note).where(Note.snapshot_id.in_(ids))
        if f.q:
            distance = Note.embedding.cosine_distance(rag.lexical(f.q))
            query = query.where(
                Note.content.icontains(f.q, autoescape=True) | (distance < 0.65)
            ).order_by(distance)
            rows = await db.execute(
                select(KBChunk, KBDocument.title)
                .join(KBDocument)
                .where(
                    KBChunk.project_id == repo.project_id,
                    KBDocument.project_id == repo.project_id,
                    KBDocument.status == "ready",
                    KBChunk.content.icontains(f.q, autoescape=True),
                )
                .order_by(KBChunk.id)
                .limit(10)
            )
            docs = [
                Material(chunk_id=c.id, doc_type=c.doc_type, title=t, snippet=c.content[:500])
                for c, t in rows
            ]
        notes = [
            Annotation.model_validate(n, from_attributes=True)
            for n in await db.scalars(query.order_by(Note.id.desc()).limit(f.limit))
        ]
    matched = {n.sid for n in notes}
    result = []
    for s in snaps.values():
        for b in await batches(db, s):
            for item in b.items:
                if (
                    tests
                    and (item["kind"] != "test" or (item["collected"] and not item["instances"]))
                    or f.kind
                    and item["kind"] != f.kind
                ):
                    continue
                text = " ".join(
                    [
                        item["name"],
                        item["signature"],
                        item["path"],
                        *item["resources"],
                        *item["cleanup"],
                        item.get("test_id", ""),
                    ]
                )
                if f.q.casefold() in text.casefold() or f"{s.id}-{item['key']}" in matched:
                    result.append((s, item))
    result.sort(key=lambda pair: pair[1]["name"].casefold() != f.q.casefold())
    return Knowledge(
        symbols=[entry(repo, s, i) for s, i in result[f.offset : f.offset + f.limit]],
        notes=notes,
        documents=docs,
    )


@router.get("/knowledge")
async def knowledge(repo: Repo, db: DB, f: Annotated[Filters, Query()]) -> Knowledge:
    return await lookup(db, repo, f)


@router.get("/tests")
async def tests(repo: Repo, db: DB, f: Annotated[Filters, Query()]) -> list[Entry]:
    return (await lookup(db, repo, f, True)).symbols


async def resolve(db, repo, sid):
    if re.fullmatch(r"[1-9]\d{0,17}-[a-f0-9]{64}", sid):
        number, key = sid.split("-")
        s = await db.scalar(
            select(Snapshot)
            .filter_by(repository_id=repo.id, id=int(number))
            .where(Snapshot.status.in_(["published", "archived"]))
        )
        if s:
            for b in await batches(db, s):
                for item in b.items:
                    if item["key"] == key:
                        return s, entry(repo, s, item)
    raise HTTPException(404, "Unknown symbol")


class Detail(Closed):
    symbol: Entry
    publications: list[Publication]
    notes: list[Annotation]


@router.get("/symbols/{sid}")
async def detail(repo: Repo, db: DB, sid: str) -> Detail:
    s, x = await resolve(db, repo, sid)
    notes = await db.scalars(select(Note).filter_by(snapshot_id=s.id, sid=sid).order_by(Note.id))
    links = []
    if x.test_id and not s.pr_number:
        links = list(
            await db.scalars(
                select(Generation.publication)
                .where(
                    Generation.publication["repository_id"].as_integer() == repo.id,
                    Generation.publication["test_id"].astext == x.test_id,
                )
                .order_by(Generation.id)
            )
        )
    return Detail(
        publications=links,
        symbol=x,
        notes=[Annotation.model_validate(n, from_attributes=True) for n in notes],
    )


class NoteInput(Closed):
    sid: str
    content: str = Field(min_length=1, max_length=500, pattern=r"\S")
    allow_embedding: bool = False


@router.post("/knowledge/notes", status_code=201)
async def annotate(repo: Repo, who: Identity, db: DB, body: NoteInput) -> Annotation:
    s, _ = await resolve(db, repo, body.sid)
    if re.search(
        r"(?i)password|secret|bearer|token|api[_-]?key|-----BEGIN|[\w.+-]+@[\w.-]+|[a-z0-9_-]{32,}|\x00",
        body.content,
    ):
        raise HTTPException(422, "Remove sensitive material")
    n = Note(
        snapshot_id=s.id,
        sid=body.sid,
        author_id=who.user.id,
        content=body.content,
        embedding=rag.lexical(body.content) if body.allow_embedding else None,
    )
    db.add(n)
    await db.commit()
    return Annotation.model_validate(n, from_attributes=True)
