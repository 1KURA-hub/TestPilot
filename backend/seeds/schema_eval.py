import asyncio
import json
import sys
from uuid import uuid4

from app.core.db import Session
from app.main import app
from app.models import LLMCall
from sqlalchemy import select

from seeds.probe import guest


async def evaluate(n):
    first = valid = cited = total = 0
    async with app.router.lifespan_context(app):
        for i in range(n):
            async with guest() as (client, owner):
                url = f"projects/{owner.project_id}"
                spec = (
                    (await client.post(url + "/specs/import", json={"source": "target_live"}))
                    .raise_for_status()
                    .json()
                )
                body = dict(
                    spec_id=spec["spec_id"],
                    endpoint="POST /api/orders",
                    extra_requirement=f"覆盖订单数量边界，评测编号 {uuid4().hex}",
                    categories=["positive", "boundary", "negative", "auth"],
                    count_per_category=1,
                )
                response = await client.post(url + "/cases/generate", json=body)
                async with Session() as db:
                    call = await db.scalar(
                        select(LLMCall).filter_by(project_id=owner.project_id, purpose="casegen")
                    )
                if not call or call.cache_hit or call.error == "cache_only":
                    raise RuntimeError("Live model required for schema evaluation")
                if not response.is_success:
                    if call.schema_valid is False and call.error == "ValidationError":
                        continue
                    response.raise_for_status()
                cases = response.json()["cases"]
                total += len(cases)
                cited += sum(bool(c["citations"]) for c in cases)
                passed = call.schema_valid and all("需修正" not in c["tags"] for c in cases)
                first += int(passed and not call.repair_retries)
                valid += int(passed)
    print(
        json.dumps(
            dict(n=n, first_pass=first / n, after_repair=valid / n, citations=cited / total if total else 0)
        )
    )


if __name__ == "__main__":
    asyncio.run(evaluate(int(sys.argv[1])))
