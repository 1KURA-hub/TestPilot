import asyncio
import json
from uuid import uuid4

import pytest
from app.core.db import Session
from app.main import app
from app.models import ApiSpec
from app.services import casegen, llm_gateway, rag
from fastapi import HTTPException
from sqlalchemy import text
from tests.test_v3 import account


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
    async with account() as (c, root, data, _), account() as (other, _, _, _):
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
        # Retired DSL target & casegen endpoints return 410 Gone
        assert (await c.put(root + "/target/faults", json={"contract_v2": True})).status_code == 410
        assert (
            await c.post(
                root + "/cases/generate",
                json=dict(spec_id=1, endpoint="GET /api/products", categories=["positive"]),
            )
        ).status_code == 410
        assert await (async_check_hnsw())
        for _ in range(9):
            (await upload()).raise_for_status()
        assert (await upload()).status_code == 409
        assert (await c.delete(f"kb/documents/{did}")).status_code == 204


async def async_check_hnsw():
    async with Session() as db:
        return bool(
            await db.scalar(
                text(
                    "select indexdef from pg_indexes where indexname='ix_chunks_embedding' and indexdef ilike '%hnsw%'"
                )
            )
        )
