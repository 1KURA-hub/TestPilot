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
    async with app.router.lifespan_context(app), guest() as (client, owner), guest() as (other, foreign):
        root = f"projects/{owner.project_id}"
        specs = (await client.get(root + "/specs")).raise_for_status().json()
        ids = {s["version"]: s["id"] for s in specs}
        cases = (await client.get(root + "/cases")).raise_for_status().json()
        assert len(cases) == 24
        payload = dict(
            base_spec_id=ids["1.0"],
            head="target_live",
            change_summary="订单增加必填币种和金额改名",
            budget_ratio=0.5,
        )
        (await client.put(root + "/target/faults", json={"contract_v2": True})).raise_for_status()
        url = root + "/selections"
        data = (await client.post(url, json=payload)).raise_for_status().json()
        path = f"selections/{data['id']}"
        assert (await client.get(path)).raise_for_status().json() == data
        assert (await other.get(path)).status_code == 403
        assert (await other.post(url, json=payload)).status_code == 403
        alien = (await other.get(f"projects/{foreign.project_id}/specs")).json()[0]["id"]
        for key in ("head", "base_spec_id"):
            assert (await client.post(url, json={**payload, key: alien})).status_code == 403
        stored = (await client.post(url, json={**payload, "head": ids["2.0"]})).raise_for_status().json()
        assert data["head_spec_id"] == ids["2.0"] and data["items"] == stored["items"]
        diff = data["contract_diff"]
        assert diff["breaking"] and diff["base"] == "1.0" and diff["head"] == "2.0"
        renames = [c for c in diff["changes"] if c["kind"] == "rename"]
        assert len(renames) == 3 and all(
            c["loc"] == "resp"
            and c["path"] == "$.data.totalAmount"
            and c["rename_of"] == "$.data.total_amount"
            and c["rename_confidence"] >= 0.95
            for c in renames
        )
        assert any(
            c["path"] == "$.currency" and c["kind"] == "added" and c["required"] and c["loc"] == "req"
            for c in diff["changes"]
        )
        items = data["items"]
        chosen = [i["case_id"] for i in items if i["selected"]]
        assert data["total_count"] == len(items) == 24 and data["selected_count"] == len(chosen)
        assert data["compression_ratio"] == pytest.approx(1 - len(chosen) / 24)
        assert data["compression_ratio"] >= 0.5
        assert all(c["id"] in chosen for c in cases if c["priority"] == 0)
        assert all(
            i["reasons"] and sum(r["weight"] for r in i["reasons"]) == pytest.approx(i["score"])
            for i in items
        )
        assert all(any(r["factor"] == "decision" for r in i["reasons"]) for i in items)
        assert {"$.currency", "$.data.total_amount"} <= {
            field
            for field in ("$.currency", "$.data.total_amount")
            if any(field in item["reasons"][0]["detail"] for item in items[:5])
        }
        async with Session.begin() as db:
            assert not await db.scalar(select(LLMCall.id).filter_by(project_id=owner.project_id))
        # Freeze the selection before using the full suite as an independent failure oracle.
        full = await run(client, owner.project_id, [c["id"] for c in cases])
        assert full["stats"]["total"] == 24 and full["status"] == "failed"

        async def failures(rid):
            rows = (await client.get(f"runs/{rid}/results")).raise_for_status().json()
            return {r["case_id"] for r in rows if r["status"] == "failed"}

        affected = await failures(full["id"])
        print(
            f"selected={len(chosen)}/24 compression={data['compression_ratio']:.1%} recall={len(affected & set(chosen))}/{len(affected)}"
        )
        assert affected and affected <= set(chosen)
        body = dict(selection_id=data["id"], options=dict(heal_enabled=False, use_datasets=False))
        assert (await other.post(f"projects/{foreign.project_id}/runs", json=body)).status_code == 403
        rid = (await client.post(root + "/runs", json=body)).raise_for_status().json()["run_id"]
        async with asyncio.timeout(60):
            while True:
                row = (await client.get(f"runs/{rid}")).raise_for_status().json()
                if row["status"] not in ("queued", "running"):
                    break
                await asyncio.sleep(0.1)
        assert (
            row["trigger"] == "regression"
            and row["selection_id"] == data["id"]
            and row["case_ids"] == chosen
        )
        assert row["stats"]["total"] == len(chosen) and await failures(rid) == affected
        async with Session.begin() as db:
            cid = chosen[0]
            for i in range(12):
                db.add(
                    RunResult(
                        run_id=rid,
                        case_id=cid,
                        case_version=1,
                        status="failed" if i < 5 else "passed",
                        http_trace=[],
                        artifacts={},
                        duration_ms=1,
                    )
                )
            await db.flush()
            assert (await selection.history(db, owner.project_id))[cid] == (3, 10)
