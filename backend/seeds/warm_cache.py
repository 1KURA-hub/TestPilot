import asyncio

from app.main import app

from seeds.probe import guest


async def warm():
    async with app.router.lifespan_context(app), guest() as (client, owner):
        path = f"projects/{owner.project_id}"
        specs = (await client.get(path + "/specs")).raise_for_status().json()
        spec = next(s for s in specs if s["version"] == "1.0")
        cases = (await client.get(path + "/cases")).raise_for_status().json()
        case = next(c for c in cases if c["title"] == "订单数量边界")
        calls = [
            (
                path + "/cases/generate",
                dict(
                    spec_id=spec["id"],
                    endpoint="POST /api/orders",
                    categories=["positive", "boundary", "negative", "auth"],
                    count_per_category=1,
                ),
            ),
            (
                f"cases/{case['id']}/datasets/generate",
                dict(strategies=["boundary", "equivalence", "invalid", "linked"], use_llm=True),
            ),
        ]
        # D9 and D10 extend this list after healing and analysis have live routes.
        for route, payload in calls:
            result = (await client.post(route, json=payload)).raise_for_status().json()
            if result.get("dataset", {}).get("strategy", {}).get("mode") == "fallback":
                raise RuntimeError("Data generation fell back to rules; cache not warmed")
            print(route, result["meta"])


if __name__ == "__main__":
    asyncio.run(warm())
