import asyncio
import json
import sys

from app.core.db import Session
from app.main import app
from app.models import TestCase

from seeds.probe import guest, run


async def evaluate(cid):
    async with app.router.lifespan_context(app), guest() as (client, owner):
        async with Session() as db:
            case = await db.get(TestCase, cid)
            if not case or case.case_type != "api" or case.endpoint_refs[-1] != "POST /api/orders":
                raise ValueError("Expected an order creation case ID")
            # Exercise the supplied DSL in an isolated sandbox, never change the source project.
            copy = TestCase(
                project_id=owner.project_id,
                case_type="api",
                title="数量边界评测",
                category="boundary",
                status="active",
                priority=0,
                source="manual",
                steps=case.steps,
                endpoint_refs=case.endpoint_refs,
                field_refs=case.field_refs,
                citations=[],
                tags=[],
            )
            db.add(copy)
            await db.commit()
        data = (
            (
                await client.post(
                    f"cases/{copy.id}/datasets/generate", json=dict(strategies=["boundary"], use_llm=False)
                )
            )
            .raise_for_status()
            .json()["dataset"]
        )
        rows = [r for r in data["rows"] if r["name"].startswith("quantity=")]
        values = sorted(r["values"]["quantity"] for r in rows)
        assert {0, 1, 98, 99, 100} <= set(values), values
        (await client.put(f"datasets/{data['id']}", json=dict(rows=rows))).raise_for_status()
        for fault in (False, True):
            (
                await client.put(
                    f"projects/{owner.project_id}/target/faults", json=dict(boundary_bug=fault)
                )
            ).raise_for_status()
            result = await run(client, owner.project_id, [copy.id], True)
            failures = (
                (await client.get(f"runs/{result['id']}/results?status=failed")).raise_for_status().json()
            )
            names = [r["data_row"] for r in failures]
            print(json.dumps(dict(quantity=values, boundary_bug=fault, failed=names)))
            assert result["stats"]["total"] == len(rows)
            assert names == (["quantity=99"] if fault else []), failures
            if fault:
                assert "422" in failures[0]["error_message"]


if __name__ == "__main__":
    asyncio.run(evaluate(int(sys.argv[1])))
