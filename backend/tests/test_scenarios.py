import asyncio
import json
import secrets
from pathlib import Path

import pytest
from app.core.config import settings
from app.services import llm_gateway
from test_repositories import API, BINDING, credential
from test_v3 import account


async def setup(c, root, config, items):
    rid = (
        (await c.post(root + "/repositories", json=dict(BINDING, roots=[config])))
        .raise_for_status()
        .json()["id"]
    )
    _, auth = await credential(c, root, rid)
    base = f"repositories/{rid}/"

    async def publish(run):
        data = {
            "version": 1,
            "github_id": BINDING["github_id"],
            "workflow": BINDING["workflow"],
            "branch": "main",
            "commit_sha": str(run) * 40,
            "run_number": run,
            "attempt": 1,
            "root": config["root"],
            "framework": config["framework"],
            "total": 1,
            "part": 0,
            "items": items,
        }
        res = await c.post("ci/" + base + "snapshots", headers=auth, json=data)
        assert res.status_code == 200, res.text
        return res.json()["id"]

    snap = await publish(1)
    return base, snap, publish


@pytest.mark.parametrize(
    "sample,root,operation,condition,partition,expected",
    [
        ("devflow", "tests/api", "发帖", "未登录", "普通标题", "401"),
        ("ledger", "ledger", "库存查询", "匿名", "brass", "200"),
    ],
)
def test_scenarios(sample, root, operation, condition, partition, expected, monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "")

    async def check():
        async with account() as (c, project, *_):
            items = json.loads(
                (Path(__file__).parent / "fixtures" / f"scenario_{sample}.json").read_text()
            )
            keys = {x["name"]: x.pop("key") for x in items}
            target = items[0]["path"]
            config = dict(
                API, root=root, workdir=root, case_paths=[root], reports=[], cleanup="fixture"
            )
            base, snap, publish = await setup(c, project, config, items)
            test_sid = f"{snap}-" + keys[items[0]["name"]]
            sid = f"{snap}-" + keys["anonymous_client"]
            note = {
                "sid": test_sid,
                "content": f"操作={operation}；条件={condition}；输入={partition}；预期={expected}",
            }
            (await c.post(base + "knowledge/notes", json=note)).raise_for_status()
            design = {
                "goal": operation,
                "operation": operation,
                "condition": condition,
                "partition": partition,
                "preconditions": [],
                "expectations": [{"expected": expected, "source": "request"}],
                "symbol_ids": [sid],
                "cleanup": "复用 Fixture",
                "gaps": [],
            }
            request = {
                "root": root,
                "framework": "pytest",
                "target_path": target,
                "kind": "requirement",
                "commit_sha": "1" * 40,
                "requirement": f"{condition}{operation}返回{expected}",
            }

            async def create(**opts):
                res = await c.post(base + "scenarios", json=dict(request, **opts))
                assert res.status_code == 201, res.text
                return res.json()

            offline = await create()
            assert offline["current"]["evidence"]["model_status"] == "unavailable"
            row = await create(design=design)
            url = f"scenarios/{row['id']}"
            ev = row["current"]["evidence"]
            assert ev["coverage"] == "equivalent" and ev["matches"][0]["sid"] == test_sid
            assert ev["matches"][0]["source_url"].endswith(target + "#L" + str(items[0]["line"]))
            assert "missing_cleanup" in ev["blockers"]
            assert (
                await c.post(url + "/review", json={"version": 1, "action": "confirm"})
            ).status_code == 409
            dup = await c.post(
                url + "/review",
                json={"version": 1, "action": "duplicate", "duplicate_sid": test_sid},
            )
            assert dup.json()["current"]["status"] == "duplicate"
            edge = await create(design=dict(design, partition="空值"))
            assert edge["current"]["evidence"]["coverage"] == "partial"
            wrong = await create(design=dict(design, symbol_ids=[test_sid]))
            assert "invalid_symbol:" + test_sid in wrong["current"]["evidence"]["blockers"]
            bad = await create(
                design=dict(
                    design, expectations=[{"expected": expected, "source": "chunk:999999999"}]
                )
            )
            assert bad["current"]["evidence"]["coverage"] == "insufficient"
            conflict = await create(design=design, requirement=request["requirement"] + "且返回403")
            assert "conflicting_requirements" in conflict["current"]["evidence"]["blockers"]
            assert (
                await c.post(
                    base + "scenarios", json=dict(request, design=dict(design, goal="print(1)"))
                )
            ).status_code == 422
            await publish(2)
            assert (await c.get(url)).json()["stale"]
            assert (
                await c.post(
                    url + "/review", json={"version": 2, "action": "edit", "design": design}
                )
            ).status_code == 409
            assert (await c.post(base + "scenarios", json=request)).status_code == 409

    asyncio.run(check())


def test_review_and_cache_isolation(monkeypatch):
    # Keep parallel cookie verification independent of the Redis pool across pytest loops.
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))
    monkeypatch.setattr(settings, "llm_api_key", "local-test")
    monkeypatch.setattr(settings, "llm_strict_tools", True)
    calls = []

    async def provider(url, key, body):
        data = json.loads(body["messages"][1]["content"])
        ctx = data["context"]
        assert body["tools"][0]["function"]["strict"]
        calls.append(ctx)
        design = {
            "goal": "库存",
            "operation": "查询",
            "condition": "匿名",
            "partition": "边界",
            "preconditions": [],
            "expectations": [{"expected": "404", "source": "request"}],
            "symbol_ids": [ctx["symbols"][0]["sid"]],
            "cleanup": "只读",
            "gaps": [],
        }
        return {
            "choices": [
                {"message": {"tool_calls": [{"function": {"arguments": json.dumps(design)}}]}}
            ]
        }

    monkeypatch.setattr(llm_gateway, "post", provider)

    async def check():
        async with account() as (c, project, *_):
            request = {
                "root": "spec",
                "framework": "pytest",
                "target_path": "spec/unit/test_read.py",
                "kind": "api",
                "commit_sha": "1" * 40,
                "requirement": "库存查询返回404",
            }
            url = None
            for i in range(2):
                if i:
                    project = "projects/" + str(
                        (await c.post("projects", json={"name": "two"})).json()["project_id"]
                    )
                    assert (await c.get(url)).status_code == 404
                helper = {
                    "path": "spec/unit/conftest.py",
                    "scope": "spec/unit",
                    "line": 1,
                    "kind": "fixture",
                    "name": "client",
                    "signature": "()",
                    "content_hash": "b" * 64,
                }
                base, _, _ = await setup(c, project, dict(API, cleanup="read_only"), [helper])

                async def create(base=base):
                    return (
                        (await c.post(base + "scenarios", json=request)).raise_for_status().json()
                    )

                row = await create()
                assert row["current"]["status"] == "pending", row
                assert (await create())["current"]["evidence"]["model_status"] == "cache"
                url = f"scenarios/{row['id']}"

                async def review(version, action, url=url, **extra):
                    return await c.post(
                        url + "/review", json=dict(version=version, action=action, **extra)
                    )

                responses = await asyncio.gather(review(1, "confirm"), review(1, "confirm"))
                assert sorted(x.status_code for x in responses) == [200, 409]
                design = row["current"]["evidence"]["design"]
                edited = (await review(2, "edit", design=dict(design, condition="登录"))).json()
                assert edited["current"]["status"] == "pending"
                assert edited["history"][-1]["status"] == "confirmed"
                assert (await review(2, "confirm")).status_code == 409
                assert (await review(3, "reject")).json()["current"]["status"] == "rejected"
            assert len(calls) == 2 and calls[0]["project_id"] != calls[1]["project_id"]
            assert calls[0]["symbols"] != calls[1]["symbols"]

    asyncio.run(check())


def test_local_visibility_and_fallback(monkeypatch):
    monkeypatch.setattr(settings, "llm_api_key", "local-test")
    monkeypatch.setattr(settings, "llm_strict_tools", True)
    calls = []

    async def provider(url, key, body):
        calls.append(body)
        context = json.loads(body["messages"][1]["content"])["context"]
        assert len(context["symbols"]) == 1
        assert context["symbols"][0]["name"] == "scoped"
        assert context["approved"] == {}
        if "tools" in body:
            return {"choices": []}
        assert body["response_format"] == {"type": "json_object"}
        return {"choices": [{"message": {"content": '{"code":"invalid"}'}}]}

    monkeypatch.setattr(llm_gateway, "post", provider)

    async def check():
        async with account() as (c, project, *_):
            helpers = [
                {
                    "path": p + "/conftest.py",
                    "scope": p,
                    "line": 1,
                    "kind": "fixture",
                    "name": "scoped",
                    "signature": "()",
                    "content_hash": "a" * 64,
                }
                for p in ("spec", "spec/unit", "spec/other")
            ]
            base, _, _ = await setup(c, project, dict(API, helper_paths=["spec"]), helpers)
            request = {
                "root": "spec",
                "framework": "pytest",
                "commit_sha": "1" * 40,
                "target_path": "spec/unit/test_read.py",
                "kind": "change",
                "requirement": "查询库存",
            }
            row = (await c.post(base + "scenarios", json=request)).raise_for_status().json()
            assert row["current"]["status"] == "draft"
            assert row["current"]["evidence"]["model_status"] == "unavailable"
            assert len(calls) == 3 and len(calls[-1]["messages"]) == 4
            assert (
                await c.post(
                    base + "scenarios", json=dict(request, approved_refs=["note:999999999"])
                )
            ).status_code == 422

    asyncio.run(check())


def test_playwright_rule_and_approval_expiry():
    from aitp_protocol.snapshot import Symbol, digest
    from app.core.db import Session
    from app.models import KBChunk, KBDocument
    from app.services.rag import lexical
    from test_repositories import UI

    async def check():
        async with account() as (c, project, data, _):

            async def rule(content):
                async with Session.begin() as db:
                    fields = {"project_id": data["project_id"], "doc_type": "rule", "meta": {}}
                    doc = KBDocument(
                        **fields,
                        title="库存查询",
                        source_name="stock.md",
                        content_hash=digest(content),
                        status="ready",
                    )
                    db.add(doc)
                    await db.flush()
                    chunk = KBChunk(
                        **fields,
                        document_id=doc.id,
                        chunk_index=0,
                        content=content,
                        embedding=lexical(content),
                    )
                    db.add(chunk)
                    await db.flush()
                    return f"chunk:{chunk.id}"

            source = await rule("匿名库存查询空值返回404")
            page = Symbol(
                path="browser/support/Card.ts",
                scope="browser/support/Card.ts",
                kind="page",
                name="Card",
                line=1,
                signature="(page)",
                content_hash="d" * 64,
            )
            assertion = Symbol(
                path="browser/support/check.ts",
                scope="browser/support/check.ts",
                kind="function",
                name="checkUnits",
                line=1,
                signature="(card)",
                content_hash="a" * 64,
                dependencies=[page.key],
            )
            base, snap, _ = await setup(
                c,
                project,
                dict(UI, helper_paths=["browser/support"], cleanup="read_only"),
                [page.model_dump(), assertion.model_dump()],
            )
            design = {
                "goal": "库存",
                "operation": "库存查询",
                "condition": "匿名",
                "partition": "空值",
                "preconditions": [],
                "expectations": [{"expected": "404", "source": source}],
                "symbol_ids": [f"{snap}-{assertion.key}"],
                "cleanup": "只读",
                "gaps": [],
            }
            request = {
                "root": "browser",
                "framework": "playwright",
                "target_path": "browser/e2e/card.spec.ts",
                "kind": "change",
                "commit_sha": "1" * 40,
                "requirement": "匿名库存查询空值",
                "design": design,
            }
            row = (await c.post(base + "scenarios", json=request)).raise_for_status().json()
            ev = row["current"]["evidence"]
            assert ev["coverage"] == "candidate" and ev["blockers"] == []
            assert ev["symbols"][0]["dependency_ids"] == [f"{snap}-{page.key}"]
            url = f"scenarios/{row['id']}"
            confirmed = await c.post(url + "/review", json={"version": 1, "action": "confirm"})
            assert confirmed.json()["current"]["status"] == "confirmed"
            await rule("匿名库存查询空值返回200")
            assert (await c.get(url)).json()["stale"]
            edit = (
                (
                    await c.post(
                        url + "/review", json={"version": 2, "action": "edit", "design": design}
                    )
                )
                .raise_for_status()
                .json()
            )
            assert edit["current"]["status"] == "draft"
            assert "conflicting_requirements" in edit["current"]["evidence"]["blockers"]
            assert (
                await c.post(url + "/review", json={"version": 3, "action": "confirm"})
            ).status_code == 409

    asyncio.run(check())
