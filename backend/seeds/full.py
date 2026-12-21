import asyncio
import json
import math
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace

from app.api.v1.guest import proxy
from app.core.config import settings
from app.core.db import Session, engine
from app.models import ApiSpec, Dataset, KBChunk, KBDocument, Selection, TestCase, TestRun
from app.schemas.platform import Faults
from app.services import llm_gateway, rag, specs
from app.services.cases import references, validate
from arq import create_pool
from arq.connections import RedisSettings
from sqlalchemy import delete, select

from seeds.report import seed_report
from seeds.catalog import api_cases, ui_cases
from seeds.minimal import cases, ensure_template

ROOT = Path(__file__).parent
DOCS = {
    "订单与结算": "requirement",
    "业务规则": "rule",
    "历史缺陷": "defect",
    "OpenAPI-v1": "openapi",
    "演示剧本": "requirement",
}


async def prepare(owner, documents):
    cache = ROOT / "embeddings_cache.json"
    texts = [t for name, kind, data in documents for t, _ in rag.chunks(name, kind, data)]
    digest = sha256(llm_gateway.canonical([settings.embed_model, texts]).encode()).hexdigest()
    if cache.exists():
        saved = json.loads(cache.read_text())
        if saved["digest"] == digest:
            vectors = saved["vectors"]
            if len(vectors) != len(texts) or any(
                len(v) != 1024 or not any(v) or not all(map(math.isfinite, v)) for v in vectors
            ):
                raise ValueError("Invalid embedding cache")
            return settings.embed_model, vectors
    if not settings.embed_api_key:
        return rag.OFFLINE, [rag.lexical(t) for t in texts]
    vectors = await llm_gateway.embed(owner, texts)
    tmp = cache.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(digest=digest, vectors=vectors)))
    tmp.replace(cache)
    return settings.embed_model, vectors


async def seed():
    async with Session.begin() as db:
        project = await ensure_template(db)
    pid = project.id
    owner = SimpleNamespace(project_id=pid, user=SimpleNamespace(id=project.owner_id, is_guest=False))
    documents = [
        (title + ".md", kind, (ROOT / "docs" / (title + ".md")).read_bytes())
        for title, kind in DOCS.items()
    ]
    model, vectors = await prepare(owner, documents)
    await proxy(project, "POST")
    try:
        v1 = await specs.live(project)
        await proxy(project, "PUT", {"contract_v2": True})
        v2 = await specs.live(project)
    finally:
        await proxy(project, "POST")
    assert [s["info"]["version"] for s in (v1, v2)] == ["1.0", "2.0"]
    async with Session.begin() as db:
        await ensure_template(db)
        previous = await db.scalar(select(TestRun).filter_by(project_id=pid, status="passed"))
        stored = list(
            await db.scalars(select(KBDocument).filter_by(project_id=pid).order_by(KBDocument.id))
        )
        if (
            previous
            and previous.stats["passed"] == 24
            and [d.content_hash for d in stored] == [sha256(d).hexdigest() for _, _, d in documents]
            and stored[0].meta["embedding"] == model
        ):
            print("Template already seeded", pid, model, previous.stats)
            await seed_report(project, previous.id)
            return
        for table in (TestRun, Selection, TestCase, KBDocument, ApiSpec):
            await db.execute(delete(table).filter_by(project_id=pid))
        for raw in (v1, v2):
            db.add(
                ApiSpec(
                    project_id=pid,
                    version=raw["info"]["version"],
                    source="target_live",
                    raw=raw,
                    fields_flat=specs.flatten(raw),
                    content_hash=sha256(llm_gateway.canonical(raw).encode()).hexdigest(),
                )
            )
        citations = {}
        for name, kind, data in documents:
            size = len(rag.chunks(name, kind, data))
            result = await rag.index(db, owner, name, kind, data, prepared=vectors[:size], model=model)
            vectors = vectors[size:]
            for chunk in await db.scalars(select(KBChunk).filter_by(document_id=result["doc_id"])):
                citations[chunk.content.splitlines()[0].lstrip("# ")] = dict(
                    chunk_id=chunk.id, title=Path(name).stem, doc_type=kind, snippet=chunk.content[:150]
                )
        ids = []
        for kind, items in [("api", api_cases()), ("ui", ui_cases())]:
            for title, category, steps in items:
                validate(kind, steps)
                endpoints, fields = references(steps)
                if kind == "ui":
                    endpoints = (
                        ["POST /api/auth/token", "POST /api/orders"]
                        if any(s["kind"] == "click" for s in steps)
                        else ["GET /api/products"]
                    )
                    fields = ["$.quantity", "$.coupon_code"]
                if title == "订单数量边界":
                    citation = citations["BUG-0312 订单数量上限少算一件"]
                else:
                    citation = citations[endpoints[-1]] if kind == "api" else citations["提交与核对"]
                case = TestCase(
                    project_id=pid,
                    title=title,
                    category=category,
                    case_type=kind,
                    status="active",
                    source="seed",
                    steps=steps,
                    priority=0 if title in cases else 1 if category != "negative" else 2,
                    endpoint_refs=endpoints,
                    field_refs=fields or ["$"],
                    citations=[citation],
                    tags=["smoke"] if title in cases else [category],
                )
                db.add(case)
                await db.flush()
                ids.append(case.id)
                if title == "订单数量边界":
                    db.add(
                        Dataset(
                            case_id=case.id,
                            name="数量边界",
                            strategy={"strategies": ["boundary"]},
                            rows=[
                                dict(
                                    name=f"qty_{q}",
                                    category="boundary",
                                    values=dict(sku_id=1, quantity=q),
                                    expect=dict(status=201 if 1 <= q <= 99 else 422),
                                )
                                for q in (0, 1, 2, 98, 99, 100)
                            ],
                        )
                    )
        assert len(ids) == 24
        run = TestRun(
            project_id=pid,
            case_ids=ids,
            trigger="manual",
            status="queued",
            options=dict(heal_enabled=False, use_datasets=False),
            env_snapshot=dict(faults=Faults().model_dump(), spec_version="1.0"),
        )
        db.add(run)
    queue = await create_pool(RedisSettings.from_dsn(settings.redis_url))
    try:
        job = await queue.enqueue_job("execute_run", run.id)
        await job.result(timeout=320)
    finally:
        await queue.aclose()
        await proxy(project, "POST")
    async with Session() as db:
        result = await db.get(TestRun, run.id)
        print("Template", pid, model, "run", result.id, result.status, result.stats)
        if result.status != "passed" or result.stats["passed"] != 24:
            raise RuntimeError("Baseline failed")
    await seed_report(project, run.id)


async def main():
    try:
        await seed()
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
