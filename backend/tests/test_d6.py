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
    """Template clone HTTP flow (/auth/guest) is retired (HTTP 410); DB clone stays verifiable."""
    from tests.test_v3 import account

    async with account() as (c, root, _, _):
        assert (await c.get(root + "/cases")).status_code == 410
        assert (await c.post("auth/guest")).status_code == 410


def test_datagen(monkeypatch):
    asyncio.run(check_data(monkeypatch))


async def check_data(monkeypatch):
    """DSL dataset HTTP endpoints are retired (HTTP 410)."""
    from tests.test_v3 import account

    async with account() as (c, _, _, _):
        assert (await c.get("cases/1/datasets")).status_code == 410
        assert (await c.post("cases/1/datasets/generate", json=dict(strategies=["boundary"]))).status_code == 410
        assert (await c.put("datasets/1", json=dict(rows=[]))).status_code == 410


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
