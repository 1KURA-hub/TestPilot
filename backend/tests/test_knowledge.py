import asyncio

from aitp_protocol.snapshot import Symbol
from test_repositories import API, BINDING, credential
from test_v3 import account


def test_snapshot_boundaries():
    async def check():
        async with account() as (c, root, _, _legacy):
            rid = (await c.post(root + "/repositories", json=dict(BINDING, roots=[API]))).json()[
                "id"
            ]
            _, auth = await credential(c, root, rid)
            base = f"repositories/{rid}/"
            url = "ci/" + base + "snapshots"
            fix = Symbol(
                path="spec/unit/conftest.py",
                line=1,
                kind="fixture",
                name="actor",
                signature="(client)",
                scope="spec/unit",
                content_hash="e" * 64,
                cleanup=["client.close"],
            )
            case = {
                "path": "spec/unit/test_user.py",
                "line": 12,
                "kind": "test",
                "name": "test_user",
                "signature": "(actor)",
                "scope": "spec/unit",
                "content_hash": "d" * 64,
                "dependencies": [fix.key],
            }

            async def send(run, items, status=200, **options):
                data = {
                    "version": 1,
                    "github_id": "439",
                    "workflow": BINDING["workflow"],
                    "branch": "main",
                    "commit_sha": str(run) * 40,
                    "run_number": run,
                    "attempt": 1,
                    "root": "spec",
                    "framework": "pytest",
                    "total": 1,
                    "part": 0,
                    "items": items,
                }
                data.update(options)
                response = await c.post(url, json=data, headers=auth)
                assert response.status_code == status, response.text
                return response.json()

            async def tests(**params):
                return (await c.get(base + "tests", params=params)).raise_for_status().json()

            items = [case, fix.model_dump()]
            await send(1, items)
            (first,) = await tests()
            assert first["source_url"].endswith("1" * 40 + "/spec/unit/test_user.py#L12")
            detail = base + "symbols/" + first["dependency_ids"][0]
            assert (await c.get(detail)).json()["symbol"]["cleanup_status"] == "unknown"
            note = {"sid": first["sid"], "content": "库存准备", "allow_embedding": True}
            assert (await c.post(base + "knowledge/notes", json=note)).status_code == 201
            assert (
                await c.post(base + "knowledge/notes", json=dict(note, content="password=bad"))
            ).status_code == 422
            hits = (await c.get(base + "knowledge", params={"q": "库存"})).json()
            assert hits["symbols"] == [first] and hits["notes"][0]["source"] == "human"
            pending = await send(2, [case], part=1, total=2)
            assert pending["status"] == "pending" and await tests() == [first]
            assert await send(2, [case], part=1, total=2) == pending
            await send(2, [], 409, part=1, total=2)
            await send(2, [fix.model_dump()], part=0, total=2)
            assert (await tests())[0]["test_id"] == first["test_id"]
            await send(3, [case], 422)
            assert (await tests())[0]["commit_sha"] == "2" * 40
            await send(4, [], pr_number=3)
            assert await tests(pr_number=3) == [] and len(await tests()) == 1
            await send(4, [])
            assert not await tests()
            await send(5, items)
            (recreated,) = await tests()
            assert recreated["needs_review"] and recreated["test_id"] != first["test_id"]
            await send(6, [dict(case, path="spec/unit/test_new.py"), fix.model_dump()])
            assert (await tests())[0]["needs_review"]
            assert await tests(commit_sha="1" * 40) == [first]
            assert not await tests(root="other")
            assert len((await c.get(base + "syncs")).json()) == 6
            await send(7, [], total=2)
            await send(8, items)
            await send(7, [], 409, part=1, total=2)
            await send(9, [dict(case, path="other/test.py")], 422)
            proof = {
                "content_hash": fix.content_hash,
                "run_number": 9,
                "attempt": 1,
                "commit_sha": "8" * 40,
                "artifact_sha256": "c" * 64,
                "result": "residue",
            }
            await send(9, [dict(fix.model_dump(), cleanup_check=proof)], 422)
            proof["commit_sha"] = "9" * 40
            await send(9, [dict(fix.model_dump(), cleanup_check=proof)])
            hit = (await c.get(base + "knowledge", params={"kind": "fixture"})).json()["symbols"][0]
            assert hit["cleanup_status"] == "residue" and hit["cleanup_check"] == proof
            pid = (await c.post("projects", json={"name": "two"})).json()["project_id"]
            other = f"projects/{pid}"
            rid2 = (await c.post(other + "/repositories", json=dict(BINDING, roots=[API]))).json()[
                "id"
            ]
            assert (await c.get(detail)).status_code == 404
            base = f"repositories/{rid2}/"
            assert (await c.post(base + "knowledge/notes", json=note)).status_code == 404
            url = "ci/" + base + "snapshots"
            await send(1, items, 403)
            _, auth = await credential(c, other, rid2)
            await send(1, [dict(fix.model_dump(), signature="(db)")])
            hits = (await c.get(base + "knowledge", params={"q": "actor"})).json()
            assert [s["signature"] for s in hits["symbols"]] == ["(db)"] and hits["notes"] == []
            assert not (await c.get(base + "knowledge", params={"q": "库存"})).json()["notes"]

    asyncio.run(check())
