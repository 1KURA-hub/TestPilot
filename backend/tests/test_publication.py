import asyncio
import secrets

import pytest
from aitp_protocol.generation import PlaywrightIntent
from aitp_protocol.snapshot import Symbol, digest
from app.core.config import settings
from test_build_groups import API_JOB, META, UI_JOB, attempt, upload
from test_generations import evidence
from test_repositories import API, BINDING, UI
from test_scenarios import setup
from test_v3 import account, fixture


async def prepare(c, project, ui, drift=False):
    config = dict(UI if ui else API, cleanup="read_only")
    items = []

    def symbol(kind, name, *deps):
        path = "browser/e2e/old.spec.ts" if ui else "spec/unit/conftest.py"
        obj = Symbol(
            kind=kind,
            name=name,
            path=path,
            line=1,
            signature="()",
            scope=config["case_paths"][0],
            content_hash=digest(name),
            dependencies=list(deps),
        )
        items.append(obj.model_dump())
        return obj.key

    if ui:
        method = symbol("method", "Card.lookup")
        page = symbol("page", "Card", method)
        client = symbol("fixture", "client", page)
        entry = symbol("custom_test", "test", client)
        old = symbol("test", "old", entry, client)
        helpers = {"entry": entry, "fixture": client, "page": page, "method": method}
        target = "browser/e2e/card.spec.ts"
    else:
        client = symbol("fixture", "client")
        helpers = {
            "fixture": client,
            "client": symbol("class", "Inventory"),
            "method": symbol("method", "Inventory.lookup"),
        }
        old = symbol("test", "test_old", client)
        target = "spec/unit/test_read.py"
    base, snap, sync = await setup(c, project, config, items)
    rid = int(base.split("/")[1])
    refs = {k: f"{snap}-{v}" for k, v in helpers.items()}
    reg = f"{snap}-{old}"
    (
        await c.post(
            base + "knowledge/notes",
            json={"sid": reg, "content": "操作=查询；条件=匿名；输入=已知；预期=200"},
        )
    ).raise_for_status()
    design = {
        "goal": "库存",
        "operation": "查询",
        "condition": "匿名",
        "partition": "边界",
        "preconditions": [],
        "expectations": [{"expected": "404", "source": "request"}],
        "symbol_ids": list(refs.values()),
        "cleanup": "只读",
        "gaps": [],
    }
    request = {
        "root": config["root"],
        "framework": config["framework"],
        "target_path": target,
        "kind": "change",
        "commit_sha": "1" * 40,
        "requirement": "库存查询返回404",
        "design": design,
    }
    scenario = (await c.post(base + "scenarios", json=request)).raise_for_status().json()
    url = f"scenarios/{scenario['id']}"
    proof = evidence()
    if ui:
        native = dict(**refs, regression=reg, framework="playwright", expected="404", arguments=[])
        proof["diff"] = PlaywrightIntent(**native).summary().model_dump()
        proof["ui"] = [
            {
                "phase": x,
                "report_sha256": digest(str(i)),
                "failure_step": "assertion" if i == 5 else None,
            }
            for i, x in enumerate(
                ["collecting", *(["validating"] * 3), "regression", "counterexample"]
            )
        ]
    else:
        native = dict(
            **refs,
            regression=reg,
            receiver="fixture",
            arguments={"material": "silver"},
            expected_status=404,
        )
    assert not scenario["current"]["evidence"]["blockers"], scenario
    (
        await c.post(url + "/review", json={"version": 1, "action": "confirm", "native": native})
    ).raise_for_status()
    gid = (await c.post(url + "/generations", json={"version": 2})).raise_for_status().json()["id"]
    resource = f"generations/{gid}"
    assert (await c.post(resource + "/publish")).status_code == 409

    async def token(scope):
        data = {"name": scope.split(":")[1], "scopes": [scope], "repository_id": rid}
        raw = (await c.post(project + "/tokens", json=data)).raise_for_status().json()
        return {"Authorization": "Bearer " + raw["token"]}

    gen = await token("ci:generate")
    auth = await token("ci:publish")
    route = "ci/" + base + "generations/"
    source = {
        "github_id": BINDING["github_id"],
        "workflow": BINDING["workflow"],
        "branch": "main",
        "commit_sha": "1" * 40,
        "run_id": 123,
        "attempt": 1,
        "event": "workflow_dispatch",
    }
    claim = dict(source, generation_id=gid)
    lease = (
        (await c.post(route + "claim", json=claim, headers=gen)).raise_for_status().json()["lease"]
    )
    route += str(gid) + "/"
    claim.update(lease=lease)
    (
        await c.post(route + "renew", json=dict(claim, phase="cleanup"), headers=gen)
    ).raise_for_status()
    (
        await c.post(route + "report", json=dict(claim, evidence=proof), headers=gen)
    ).raise_for_status()
    route += "publication/"
    source.update(run_number=1, action="publish", run_id=124)
    assert (await c.post(route + "claim", json=source, headers=auth)).status_code == 409
    if drift:
        await sync(2)
        assert "stale" in (await c.get(resource)).json()["publish_blockers"]
        assert (await c.post(resource + "/publish")).status_code == 409
        return
    for _ in range(2):
        task = (await c.post(resource + "/publish")).raise_for_status().json()
        assert task["publication"]["status"] == "requested"
    assert (await c.post(route + "claim", json=source, headers=gen)).status_code == 403
    assert (
        await c.post(route + "claim", json=dict(source, branch="fork"), headers=auth)
    ).status_code == 403
    assert (
        await c.post(route + "claim", json=dict(source, commit_sha="3" * 40), headers=auth)
    ).status_code == 409
    assert (
        await c.post(route + "claim", json=source, headers=auth)
    ).raise_for_status().json() == task
    p = task["publication"]
    import json

    assert digest(json.dumps(task["approval"]["evidence"], sort_keys=True)) == p["approval_digest"]
    assert (
        digest(json.dumps(task["attempts"][-1]["evidence"], sort_keys=True)) == p["evidence_digest"]
    )
    event = dict(
        source,
        number=71,
        head_branch=p["head_branch"],
        head_sha="c" * 40,
        candidate_sha256=p["candidate_sha256"],
        state="draft",
    )

    async def send(body, code=200):
        res = await c.post(route + "events", json=body, headers=auth)
        assert res.status_code == code, res.text
        return res.json()

    await send(dict(event, candidate_sha256="9" * 64), 409)
    first = await send(event)
    assert await send(event) == first
    await send(dict(event, state="review"), 409)
    return base, resource, items, sync, p, event, send


def test_baseline_drift(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))

    async def check():
        async with account() as (c, project, *_):
            await prepare(c, project, False, drift=True)

    asyncio.run(check())


@pytest.mark.parametrize("ui", [False, True])
def test_regression(ui, monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))

    async def check():
        async with account() as (c, project, _, report):
            base, url, items, sync, p, event, send = await prepare(c, project, ui)
            job = UI_JOB if ui else API_JOB
            (await c.put(base + "build-config", json={"jobs": [job]})).raise_for_status()
            merged = dict(
                event,
                action="observe",
                event="push",
                run_number=2,
                run_id=202,
                commit_sha="2" * 40,
                state="merged",
                merge_sha="2" * 40,
            )
            assert (await send(merged))["status"] == "merged"
            await send(event, 409)
            sym = Symbol(
                path=p["path"],
                name=p["name"],
                line=1,
                scope=job["root"],
                kind="test",
                signature="()",
                content_hash=digest("definition"),
                collected=True,
                instances=[digest("card@chromium")],
            )
            items.append(sym.model_dump())
            for n, status in enumerate(
                ["skipped", "failed", "passed", "uncollected", "missing", "partial"], 2
            ):
                if status == "uncollected":
                    items[-1]["instances"] = []
                if status == "partial":
                    items.append(sym.model_dump())
                    items[-2].update(collected=True, instances=[digest("old")])
                if status == "missing":
                    items.pop()
                await sync(n)
                key = str(200 + n)
                meta = dict(META, external_run_id=key, commit_sha=str(n) * 40)
                group = (
                    (
                        await c.post(
                            "ci/build-groups",
                            json=dict(meta, repository_id=p["repository_id"]),
                            headers=report,
                        )
                    )
                    .raise_for_status()
                    .json()["id"]
                )
                if ui:
                    raw = fixture()
                    spec = raw["suites"][0]["specs"][0]
                    spec.update(id="card", title=p["name"], file="card.spec.ts")
                    spec["tests"][0]["results"] = [
                        {
                            "status": status
                            if status not in ("missing", "uncollected", "partial")
                            else "passed",
                            "duration": 2,
                            "retry": 0,
                        }
                    ]
                else:
                    raw = {
                        "attempts": [
                            attempt(
                                status
                                if status not in ("missing", "uncollected", "partial")
                                else "passed",
                                full_name="unit.test_read#test_reviewed_status",
                            )
                        ]
                    }
                (await upload(c, report, group, job, raw, key, **meta)).raise_for_status()
                (
                    await c.post(f"ci/build-groups/{group}/finalize", headers=report, json={})
                ).raise_for_status()
                body = dict(
                    merged,
                    run_number=n,
                    run_id=int(key),
                    commit_sha=meta["commit_sha"],
                    group_id=group,
                    ancestry="identical" if n == 2 else "ahead",
                    full_regression=True,
                )
                await send(dict(body, full_regression=False), 409)
                await send(dict(body, ancestry=None), 409)
                if status == "partial":
                    response = await send(body, 409)
                    assert "Partial regression coverage" in str(response)
                    continue
                result = await send(body)
                assert result["regressions"][-1]["outcome"] == status, result
                assert (
                    result["status"]
                    == {2: "merged", 3: "admitted", 4: "admitted", 5: "removed", 6: "removed"}[n]
                )
                if n == 3:
                    sid = result["sid"]
                    assert result["regressions"][-1]["result_id"]
            assert (await c.get(base + "symbols/" + sid)).json()["publications"] == [result]
            assert (await c.get(url)).json()["publication"] == result
            (await c.post("projects", json={"name": "other"})).raise_for_status()
            assert (await c.get(base + "symbols/" + sid)).status_code == 404
            assert (await c.get(url)).status_code == 404

    asyncio.run(check())


def test_review_events(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))

    async def check():
        async with account() as (c, project, *_):
            _, url, _, _, _, event, send = await prepare(c, project, False)
            for n, state in enumerate(["rejected", "closed", "changed"], 2):
                body = dict(event, action="observe", run_number=n, run_id=124 + n, state=state)
                assert (await send(body))["status"] == state
            assert (await c.post(url + "/publish")).json()["publication"]["status"] == "changed"
            await send(
                dict(body, state="merged", merge_sha="a" * 40, run_number=5, run_id=129),
                409,
            )

    asyncio.run(check())


def test_same_name_other_project(monkeypatch):
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))

    async def check():
        async with account() as (c, project_a, _, _):
            base_a, url_a, _, _, p_a, event_a, send_a = await prepare(c, project_a, False)
            merged_a = dict(
                event_a,
                action="observe",
                event="push",
                run_number=2,
                run_id=202,
                commit_sha="2" * 40,
                state="merged",
                merge_sha="2" * 40,
            )
            assert (await send_a(merged_a))["status"] == "merged"

            p2 = (await c.post("projects", json={"name": "other"})).raise_for_status().json()
            project_b = f"projects/{p2['project_id']}"
            raw_token = (
                (
                    await c.post(
                        project_b + "/tokens",
                        json={"name": "ci", "scopes": ["ci:report"]},
                    )
                )
                .raise_for_status()
                .json()
            )
            report_b = {"Authorization": "Bearer " + raw_token["token"]}

            sym = Symbol(
                path=p_a["path"],
                name=p_a["name"],
                line=1,
                scope=API_JOB["root"],
                kind="test",
                signature="()",
                content_hash=digest("definition"),
                collected=True,
                instances=[digest("same")],
            )
            base_b, _, sync_b = await setup(
                c, project_b, dict(API, cleanup="read_only"), [sym.model_dump()]
            )
            rid_b = int(base_b.split("/")[1])
            (await c.put(base_b + "build-config", json={"jobs": [API_JOB]})).raise_for_status()
            snap_b2 = await sync_b(2)

            meta = dict(META, external_run_id="202", commit_sha="2" * 40)
            group_b = (
                (
                    await c.post(
                        "ci/build-groups",
                        json=dict(meta, repository_id=rid_b),
                        headers=report_b,
                    )
                )
                .raise_for_status()
                .json()["id"]
            )
            raw = {
                "attempts": [
                    attempt("passed", full_name="unit.test_read#test_reviewed_status")
                ]
            }
            (
                await upload(c, report_b, group_b, API_JOB, raw, "202", **meta)
            ).raise_for_status()
            (
                await c.post(f"ci/build-groups/{group_b}/finalize", headers=report_b, json={})
            ).raise_for_status()

            await send_a(
                dict(
                    merged_a,
                    group_id=group_b,
                    ancestry="identical",
                    full_regression=True,
                ),
                409,
            )
            assert (
                (await c.get(f"{base_b}symbols/{snap_b2}-{sym.key}"))
                .raise_for_status()
                .json()["publications"]
                == []
            )

            (await c.post(f"projects/{p_a['project_id']}/select")).raise_for_status()
            pub = (await c.get(url_a)).raise_for_status().json()["publication"]
            assert pub["status"] == "merged"
            assert pub["regressions"] == []

    asyncio.run(check())
