import asyncio
from unittest.mock import AsyncMock

from app.core.db import Session
from app.main import app
from app.models import KBChunk
from app.schemas.platform import AiMeta
from app.services import datagen, llm_gateway
from fastapi import HTTPException
from seeds.probe import guest, run
from sqlalchemy import select


def test_clone_and_baseline():
    asyncio.run(baseline())


async def baseline():
    async with app.router.lifespan_context(app), guest() as (c, o), guest() as (other, second):
        root = f"projects/{o.project_id}"
        cases = (await c.get(root + "/cases")).raise_for_status().json()
        assert len(cases) == 24 and sum(x["case_type"] == "api" for x in cases) == 18
        assert {c["category"] for c in cases} == {"positive", "boundary", "negative", "auth"}
        assert len((await c.get(root + "/kb/documents")).json()) == 5
        async with Session() as db:
            chunks = {r.id: r for r in await db.scalars(select(KBChunk).filter_by(project_id=o.project_id))}
        assert len(chunks) >= 20 and all(len(r.embedding) == 1024 for r in chunks.values())
        assert all(
            x["citations"][0]["chunk_id"] in chunks and x["field_refs"] and x["endpoint_refs"]
            for x in cases
        )
        assert {x["version"] for x in (await c.get(root + "/specs")).json()} == {"1.0", "2.0"}
        demo, history = (await c.get(root + "/runs")).raise_for_status().json()
        assert history["stats"]["passed"] == 24
        other_demo, previous = (await other.get(f"projects/{second.project_id}/runs")).raise_for_status().json()
        assert demo["trigger"] == other_demo["trigger"] == "regression"
        assert demo["stats"]["healed"] and demo["stats"]["failed"]
        assert demo["report_token"] != other_demo["report_token"]
        assert previous["report_token"] != history["report_token"]
        results = (await c.get(f"runs/{history['id']}/results")).raise_for_status().json()
        ids = [x["id"] for x in cases]
        assert [r["case_id"] for r in results] == ids
        result = await run(c, o.project_id, ids)
        print("Guest baseline", result["id"], result["stats"])
        assert result["status"] == "passed" and result["stats"]["passed"] == 24


def test_datagen(monkeypatch):
    asyncio.run(check_data(monkeypatch))


async def check_data(monkeypatch):
    async with app.router.lifespan_context(app), guest() as (c, o), guest() as (other, _):
        cases = (await c.get(f"projects/{o.project_id}/cases")).raise_for_status().json()
        cid = next(x["id"] for x in cases if x["title"] == "订单数量边界")
        path = f"cases/{cid}/datasets"
        (seed,) = (await c.get(path)).raise_for_status().json()
        assert any(r["values"]["quantity"] == 99 for r in seed["rows"])
        body = dict(strategies=["boundary", "equivalence", "invalid", "linked"], use_llm=False)
        assert (await other.get(path)).status_code == 403
        assert (await other.post(path + "/generate", json=body)).status_code == 403

        async def generate():
            return (await c.post(path + "/generate", json=body)).raise_for_status().json()["dataset"]

        item = await generate()
        rows = item["rows"]
        assert set(r["category"] for r in rows) == set(body["strategies"])
        assert {0, 1, 2, 98, 99, 100, -1, None, "abc"} <= {r["values"]["quantity"] for r in rows}
        quantities = [r for r in rows if r["name"].startswith("quantity=")]
        assert all(type(r["values"]["quantity"]) is int for r in quantities)
        assert [(r["values"]["quantity"], r["expect"]["status"]) for r in quantities] == [
            (0, 422),
            (1, 201),
            (2, 201),
            (98, 201),
            (99, 201),
            (100, 422),
        ]
        assert any(r["expect"]["status"] == 404 for r in rows)
        assert any(r["values"].get("token") == "{{token}}" for r in rows)
        result = await run(c, o.project_id, [cid], True)
        assert result["stats"]["passed"] == len(rows) + len(seed["rows"]), (
            await c.get(f"runs/{result['id']}/results?status=failed")
        ).json()
        edit = f"datasets/{item['id']}"
        assert (await other.put(edit, json=dict(rows=rows[:1]))).status_code == 403
        assert (await c.put(edit, json=dict(rows=rows[:1]))).raise_for_status().json()["rows"] == rows[:1]
        body["use_llm"] = True
        hits = AsyncMock(return_value=[])
        monkeypatch.setattr(datagen.rag, "search", hits)
        mock = AsyncMock(
            return_value=(
                datagen.Constraints(max_total=30000, coupon_min=150),
                AiMeta(cache_hit=False, tokens=15, latency_ms=2),
            )
        )
        monkeypatch.setattr(llm_gateway, "chat", mock)
        enhanced = await generate()
        assert any(r["name"] == "总额 31000" and r["expect"]["status"] == 400 for r in enhanced["rows"])
        assert mock.await_count == 1 and hits.await_args.args[-1].doc_types == ["rule", "requirement"]
        mock.side_effect = HTTPException(503, "cache_only")
        assert (await generate())["rows"] == rows and mock.await_count == 2


def test_integer_range_with_fractional_and_exclusive_bounds():
    props = {
        "inclusive": dict(type="integer", minimum=-2.3, maximum=4.9),
        "exclusive": dict(type="integer", exclusiveMinimum=-3.0, exclusiveMaximum=5.0),
        "decimal": dict(type="number", minimum=1.25, maximum=8.75),
    }
    rows = datagen.rules(
        "POST /api/sample",
        {},
        {"properties": props},
        [],
        ["boundary"],
        datagen.Constraints(max_total=None, coupon_min=None),
    )
    for key in ("inclusive", "exclusive"):
        values = [r["values"][key] for r in rows if key in r["values"]]
        assert values == [-3, -2, -1, 3, 4, 5]
        assert all(type(v) is int for v in values)
    assert [r["values"]["decimal"] for r in rows if "decimal" in r["values"]] == [
        0.25,
        1.25,
        2.25,
        7.75,
        8.75,
        9.75,
    ]
