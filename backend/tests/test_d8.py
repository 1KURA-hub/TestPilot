import asyncio
from types import SimpleNamespace

import pytest
from app.core.db import Session
from app.main import app
from app.models import LLMCall, RunResult
from app.services import contract_diff, selection
from seeds.probe import guest, run
from sqlalchemy import select


def field(name, loc="req", kind="string", required=False, endpoint="POST /orders"):
    return dict(endpoint=endpoint, loc=loc, path="$." + name, type=kind, required=required)


def compare(before, after):
    return contract_diff.diff(
        SimpleNamespace(fields_flat=before, version="1"), SimpleNamespace(fields_flat=after, version="2")
    )


def test_diff_scope_and_breaking():
    assert not compare([], []).breaking
    optional = compare([], [field("coupon")])
    assert not optional.breaking and optional.changes[0].required is False
    assert compare([], [field("currency", required=True)]).breaking
    diff = compare(
        [field("quantity"), field("product_code"), field("shipping"), field("user_id")],
        [
            field("quantity", kind="integer"),
            field("productCode"),
            field("shipping", loc="resp"),
            field("userId", endpoint="GET /profile"),
        ],
    )
    assert diff.breaking
    assert sorted(c.kind for c in diff.changes) == [
        "added",
        "added",
        "removed",
        "removed",
        "rename",
        "type_changed",
    ]
    (renamed,) = [c for c in diff.changes if c.kind == "rename"]
    assert renamed.rename_of == "$.product_code" and renamed.rename_confidence == 1
    fuzzy = compare([field("postal_code")], [field("postalCodes")])
    assert fuzzy.changes[0].kind == "rename" and 0.85 <= fuzzy.changes[0].rename_confidence < 1
    assert compare([field("x")], []).breaking


def case(cid, priority, refs=()):
    return SimpleNamespace(
        id=cid, priority=priority, field_refs=refs, endpoint_refs=["POST /orders"], steps=[], citations=[]
    )


def test_score_threshold_budget_and_priority():
    cases = [case(1, 0), case(2, 1, ["$.total_amount"]), case(3, 2, ["$.currency"]), case(4, 3)]
    cases[1].citations = [{"chunk_id": 7}]
    changes = compare(
        [field("total_amount")], [field("totalAmount"), field("currency", required=True)]
    ).changes
    items = selection.rank_cases(cases, changes, {7: 0.85}, {2: (4, 10)}, 0.51)
    assert [i.case_id for i in items if i.selected] == [2, 3, 1]
    assert items[0].score == pytest.approx(0.5 + 0.25 + 0.15 * 0.4 + 0.075)
    assert items[1].score == pytest.approx(0.5 + 0.25 * 0.85 + 0.05)
    assert [i.case_id for i in selection.rank_cases(cases, changes, {}, {}, 0) if i.selected] == [1]
    assert [i.case_id for i in selection.rank_cases(cases, [], {}, {}, 1) if i.selected] == [1]
    assert selection.impact(cases[0], compare([], [field("optional")]).changes)[0] == 0.2
    threshold = selection.rank_cases([case(5, 2), case(6, 3)], changes, {}, {}, 1)
    assert [(i.score, i.selected) for i in threshold] == [(0.3, True), (0.275, False)]


def test_regression():
    asyncio.run(regression())


async def regression():
    """DSL spec selection HTTP endpoints are retired (HTTP 410)."""
    from tests.test_v3 import account

    async with account() as (client, root, _, _):
        assert (await client.post(root + "/selections", json={})).status_code == 410
        assert (await client.get("selections/1")).status_code == 410
