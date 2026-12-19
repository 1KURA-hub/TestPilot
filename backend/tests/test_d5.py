import asyncio
import json
from uuid import uuid4

import pytest
from app.core.db import Session
from app.main import app
from app.models import ApiSpec
from app.services import casegen, llm_gateway, rag
from fastapi import HTTPException
from seeds.probe import guest
from sqlalchemy import text


def test_chunks():
    assert len(rag.chunks("rules.md", "rule", b"# first\n" + b"a" * 670 + b"\n# second")) == 3
    assert [m["defect_id"] for _, m in rag.chunks("x.txt", "defect", b"BUG-0312 x\n---\nBUG-0298 y")] == [
        "BUG-0312",
        "BUG-0298",
    ]
    assert rag.chunks("x.yaml", "rule", b"key: 1")[0][0] == '{"key":1}'
    for name, data in [("x.txt", b"x" * (rag.LIMIT + 1)), ("x.json", b"{")]:
        with pytest.raises(HTTPException):
            rag.chunks(name, "rule", data)
    schema = llm_gateway.strict_schema(casegen.GeneratedCaseBatch)
    for model in schema["$defs"].values():
        assert model["additionalProperties"] is False and set(model["required"]) == set(model["properties"])


def test_generation(monkeypatch):
    asyncio.run(exercise(monkeypatch))


async def exercise(monkeypatch):
    key = uuid4().hex
    monkeypatch.setattr(llm_gateway.settings, "embed_api_key", "mock")
    monkeypatch.setattr(llm_gateway.settings, "llm_api_key", "mock")
    monkeypatch.setattr(llm_gateway.settings, "embed_model", key)
    monkeypatch.setattr(llm_gateway.settings, "llm_model", key)
    monkeypatch.setattr(llm_gateway, "keys", lambda owner: (key, key + "budget"))

    async def post(url, secret, body):
        if "input" in body:
            return dict(
                data=[dict(index=i, embedding=[1.0] + [0.0] * 1023) for i, _ in enumerate(body["input"])]
            )
        step = dict(
            name="查询商品",
            method="GET",
            path="/api/products",
            body_json=None,
            headers=[],
            extracts=[],
            asserts=[dict(type="status", expr=None, op=None, value_json="200")],
        )
        case = dict(
            title="商品",
            category="positive",
            priority=1,
            rationale="",
            citations=[1],
            steps=[step],
            data_requirements=[],
        )
        args = json.dumps(dict(cases=[case, dict(case, steps=[dict(step, body_json="{")])]))
        return dict(choices=[dict(message=dict(tool_calls=[dict(function=dict(arguments=args))]))])

    monkeypatch.setattr(llm_gateway, "post", post)
    async with app.router.lifespan_context(app), guest() as (c, o), guest() as (other, _):
        root = f"projects/{o.project_id}"
        url = root + "/kb/documents"
        for doc in (await c.get(url)).json():
            (await c.delete(f"kb/documents/{doc['id']}")).raise_for_status()

        async def upload():
            return await c.post(url, data={"doc_type": "rule"}, files={"file": ("a.md", b"rule")})

        did = (await upload()).raise_for_status().json()["doc_id"]
        assert (await other.delete(f"kb/documents/{did}")).status_code == 403
        hits = (
            (await c.post(root + "/kb/search", json=dict(query="qty", doc_types=["rule"])))
            .raise_for_status()
            .json()
        )
        assert len(hits) == 1 and hits[0]["score"] == 1
        assert (
            await c.post(root + "/kb/search", json=dict(query="qty", doc_types=["defect"]))
        ).json() == []
        await c.put(root + "/target/faults", json={"contract_v2": True})
        async with Session.begin() as db:
            from sqlalchemy import delete

            await db.execute(delete(ApiSpec).filter_by(project_id=o.project_id))
            assert await db.scalar(
                text(
                    "select indexdef from pg_indexes where indexname='ix_chunks_embedding' and indexdef ilike '%hnsw%'"
                )
            )
        for new in (True, False):
            spec = (
                (await c.post(root + "/specs/import", json=dict(source="target_live")))
                .raise_for_status()
                .json()
            )
            assert spec["is_new"] is new
        async with Session() as db:
            row = await db.get(ApiSpec, spec["spec_id"])
            assert any(f["path"] == "$.currency" and f["required"] for f in row.fields_flat)
            assert any(f["path"] == "$.data.totalAmount" for f in row.fields_flat)
            assert len(rag.chunks("s.json", "openapi", json.dumps(row.raw).encode())) == 6
        result = await c.post(
            root + "/cases/generate",
            json=dict(
                spec_id=spec["spec_id"],
                endpoint="GET /api/products",
                categories=["positive"],
                count_per_category=2,
            ),
        )
        a, b = result.raise_for_status().json()["cases"]
        assert a["citations"] and "需修正" in b["tags"] and a["status"] == "draft"
        body = dict(case_ids=[a["id"], b["id"]])
        assert (await other.post("cases/confirm", json=body)).status_code == 403
        assert (await c.post("cases/confirm", json=body)).status_code == 422
        edit = {k: a[k] for k in ("steps", "title", "priority", "tags")}
        (await c.put(f"cases/{b['id']}", json=edit)).raise_for_status()
        assert [
            x["status"] for x in (await c.post("cases/confirm", json=body)).raise_for_status().json()
        ] == ["active", "active"]
        for _ in range(8):
            (await upload()).raise_for_status()
        assert (await upload()).status_code == 409
        assert (await c.delete(f"kb/documents/{did}")).status_code == 204
