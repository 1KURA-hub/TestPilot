import json
import re
from hashlib import sha256
from pathlib import Path

import yaml
from app.models import KBChunk, KBDocument, Project
from app.schemas.platform import SearchHit
from app.services import llm_gateway, specs
from fastapi import HTTPException
from sqlalchemy import func, select

LIMIT = 1024 * 1024


def chunks(name, kind, data):
    if len(data) > LIMIT:
        raise HTTPException(413, "Document exceeds 1 MiB")
    suffix = Path(name).suffix.lower()
    if suffix not in (".txt", ".md", ".yaml", ".yml", ".json"):
        raise HTTPException(415, "Expected md, txt, yaml or json")
    try:
        text = data.decode("utf-8-sig").strip()
        if not text or "\x00" in text:
            raise ValueError
        if suffix in (".yaml", ".yml", ".json"):
            if suffix == ".json":
                raw = json.loads(text)
            else:
                if any(isinstance(t, yaml.tokens.AliasToken) for t in yaml.scan(text)):
                    raise ValueError
                raw = yaml.safe_load(text)
            text = llm_gateway.canonical(raw)
            if kind == "openapi":
                if not raw["info"]["version"]:
                    raise ValueError
                fields = specs.flatten(raw)
                result = []
                for ep, op in specs.operations(raw):
                    names = [f["path"] for f in fields if f["endpoint"] == ep]
                    result.append(
                        (
                            ep
                            + " "
                            + op.get("summary", "")
                            + " "
                            + " ".join(names)
                            + "\n"
                            + llm_gateway.canonical(op),
                            dict(endpoint=ep, fields=names),
                        )
                    )
                if not result:
                    raise ValueError
                return result
        pattern = r"(?=^#{1,6}\s+)"
        if kind == "defect":
            pattern = r"(?=^(?:#{1,6}\s+|BUG-\d+))|^---+\s*$"
        result = []
        for section in re.split(pattern, text, flags=re.M):
            section = section.strip()
            if not section:
                continue
            match = re.search(r"BUG-\d+", section)
            meta = {"defect_id": match[0]} if kind == "defect" and match else {}
            while section:
                result.append((section[:500], meta))
                section = section[450:] if len(section) > 500 else ""
        if not result or len(result) > 3000:
            raise ValueError
        return result
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError, yaml.YAMLError) as exc:
        raise HTTPException(422, "Invalid document or OpenAPI schema") from exc


OFFLINE = "char-ngram-1024-v1"


def lexical(text):
    # Offline seed retrieval uses a separate feature space from dense BGE vectors.
    vector = [0.0] * 1024
    text = text.casefold().strip() or " "
    for n in (1, 2, 3):
        for i in range(len(text) - n + 1):
            key = int.from_bytes(sha256(text[i : i + n].encode()).digest()[:4], "big")
            vector[key % 1024] += n
    return vector


async def offline(db, pid):
    return (
        await db.scalar(
            select(KBDocument.id)
            .filter_by(project_id=pid)
            .where(KBDocument.meta["embedding"].as_string() == OFFLINE)
        )
        is not None
    )


async def index(db, owner, name, kind, data, *, prepared=None, model=None):
    parts = chunks(name, kind, data)
    pid = owner.project_id
    await db.get(Project, pid, with_for_update={"key_share": True})
    if await db.scalar(select(func.count()).select_from(KBDocument).filter_by(project_id=pid)) >= 10:
        raise HTTPException(409, "Project limit: 10 documents")
    texts = [text for text, _ in parts]
    if prepared is not None:
        vectors = prepared
    elif await offline(db, pid):
        model = OFFLINE
        vectors = [lexical(t) for t in texts]
    else:
        vectors = await llm_gateway.embed(owner, texts)
    doc = KBDocument(
        project_id=pid,
        doc_type=kind,
        title=Path(name).stem,
        source_name=name,
        content_hash=sha256(data).hexdigest(),
        meta={"chunks": len(parts), "embedding": model or llm_gateway.settings.embed_model},
        status="ready",
    )
    db.add(doc)
    await db.flush()
    for i, ((text, meta), vector) in enumerate(zip(parts, vectors, strict=True)):
        db.add(
            KBChunk(
                project_id=pid,
                document_id=doc.id,
                doc_type=kind,
                chunk_index=i,
                content=text,
                meta=meta,
                embedding=vector,
            )
        )
    return dict(doc_id=doc.id, chunks=len(parts))


async def search(db, owner, body):
    if await offline(db, owner.project_id):
        vector = lexical(body.query)
    else:
        (vector,) = await llm_gateway.embed(owner, [body.query])
    distance = KBChunk.embedding.cosine_distance(vector)
    stmt = (
        select(KBChunk, KBDocument.title, distance)
        .join(KBDocument)
        .where(KBChunk.project_id == owner.project_id)
    )
    if body.doc_types is not None:
        stmt = stmt.where(KBChunk.doc_type.in_(body.doc_types))
    rows = (await db.execute(stmt.order_by(distance).limit(body.top_k))).all()
    # Filtering after HNSW can starve small tenants. Force exact search on a short page.
    if len(rows) < body.top_k:
        rows = (await db.execute(stmt.order_by(distance + 0.0, KBChunk.id).limit(body.top_k))).all()
    rows.sort(key=lambda row: (row[2], row[0].id))
    return [
        SearchHit(chunk_id=c.id, doc_type=c.doc_type, title=title, content=c.content, score=1 - d)
        for c, title, d in rows
    ]
