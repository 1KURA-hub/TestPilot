import asyncio

from aitp_protocol.snapshot import Symbol, digest
from test_build_groups import META, UI_JOB, upload
from test_repositories import BINDING, UI, credential
from test_v3 import account, fixture


def symbol(path, name, kind="test", dependencies=(), **kw):
    return Symbol(
        path=path,
        name=name,
        kind=kind,
        line=1,
        scope=path,
        signature="()",
        content_hash=digest(name),
        dependencies=[x.key for x in dependencies],
        **kw,
    )


def test_shared_impact_lease_report_and_repair():
    async def check():
        async with account() as (c, root, _, auth):
            config = dict(UI, helper_paths=["browser/support"], cleanup="read_only")
            rid = (
                (await c.post(root + "/repositories", json=dict(BINDING, roots=[config])))
                .raise_for_status()
                .json()["id"]
            )
            _, sync = await credential(c, root, rid)
            url = f"repositories/{rid}"
            source = dict(
                github_id=BINDING["github_id"],
                workflow=BINDING["workflow"],
                branch="main",
                commit_sha=META["commit_sha"],
                run_number=2,
                attempt=1,
            )
            raw = fixture()
            loc = symbol("browser/support/OrderPage.ts", "OrderPage.buy.locator1", "locator")
            method = symbol(loc.path, "OrderPage.buy", "method", [loc])
            items = [loc, method]
            specs = raw["suites"][0]["specs"]
            for i, spec in enumerate(specs):
                spec["id"] = str(i)
                key = digest(str(i) + "@" + spec["tests"][0]["projectName"])
                items.append(
                    symbol(
                        f"browser/e2e/{i}.spec.ts",
                        spec["title"],
                        dependencies=[method],
                        collected=True,
                        instances=[key],
                    )
                )
            items.append(
                symbol(
                    "browser/e2e/other.spec.ts",
                    "other",
                    collected=True,
                    instances=[digest("other")],
                )
            )
            batch = dict(
                source,
                version=1,
                root="browser",
                framework="playwright",
                part=0,
                total=1,
                items=[x.model_dump() for x in items],
            )
            for body in [
                dict(batch, commit_sha="b" * 40, run_number=1),
                dict(batch, changes=dict(baseline="b" * 40, paths=[loc.path])),
            ]:
                (
                    await c.post("ci/" + url + "/snapshots", headers=sync, json=body)
                ).raise_for_status()
            q = dict(root="browser", commit_sha=source["commit_sha"])
            impact = (await c.get(url + "/impact", params=q)).raise_for_status().json()
            assert not impact["full"] and len(impact["tests"]) == 2
            assert "OrderPage.buy" in impact["tests"][0]["reasons"][0]
            fallback = (await c.get(url + "/impact", params=dict(q, baseline="c" * 40))).json()
            assert fallback["full"] and len(fallback["tests"]) == 3
            reg = url + "/regressions"
            assert (await c.post(reg, json=dict(q, extra=["0" * 64]))).status_code == 422
            other = next(t for t in fallback["tests"] if t["name"] == "other")
            task = (
                (await c.post(reg, json=dict(q, extra=[other["test_id"]])))
                .raise_for_status()
                .json()
            )
            assert len(task["selection"]["tests"]) == 3
            path = reg + "/" + str(task["id"])
            pending = "ci/" + reg + "/pending"
            params = {"commit_sha": source["commit_sha"]}
            assert (await c.get(pending, params=params, headers=sync)).json() == [task["id"]]
            assert (await c.get(pending, params=params, headers=auth)).status_code == 403
            assert (await c.get(pending, params={"commit_sha":"f"*40}, headers=sync)).json() == []
            assert (await c.post(reg, json=dict(q, exact=True))).status_code == 422
            exact = (await c.post(reg, json=dict(q, exact=True, extra=[other["test_id"]]))).raise_for_status().json()
            claimed = (await c.post(f"ci/{reg}/{exact['id']}/claim", headers=sync,
                                    json=dict(source, run_id=888, event="workflow_dispatch"))).raise_for_status().json()
            assert not claimed["selection"]["full"]
            assert [t["name"] for t in claimed["selection"]["tests"]] == ["other"]
            runner = dict(source, run_id=42, event="push")
            grant = (
                (await c.post("ci/" + path + "/claim", json=runner, headers=sync))
                .raise_for_status()
                .json()
            )
            assert (
                await c.post("ci/" + path + "/claim", json=runner, headers=sync)
            ).status_code == 409
            assert "lease" not in (await c.get(path)).json()
            assert (await c.get(pending, params=params, headers=sync)).json() == []
            (await c.put(url + "/build-config", json=dict(jobs=[UI_JOB]))).raise_for_status()
            gid = (
                (await c.post("ci/build-groups", headers=auth, json=dict(META, repository_id=rid)))
                .raise_for_status()
                .json()["id"]
            )
            b = (await upload(c, auth, gid, UI_JOB, raw, "shared")).raise_for_status().json()
            (
                await c.post(f"ci/build-groups/{gid}/finalize", headers=auth, json={})
            ).raise_for_status()
            result = dict(runner, group_id=gid, lease=grant["lease"])
            assert (
                await c.post(
                    "ci/" + path + "/report", headers=sync, json=dict(result, lease="wrong")
                )
            ).status_code == 403
            assert (
                await c.post("ci/" + path + "/report", headers=sync, json=result)
            ).raise_for_status().json()["status"] == "incomplete"
            context = (
                (await c.get(f"ci/builds/{b['build_id']}/repair-context", headers=auth))
                .raise_for_status()
                .json()
            )
            failure = context["failures"][0]
            action = failure["scope"]["actions"][0]
            assert len(action["callers"]) == 2
            op = dict(
                file=loc.path,
                op="replace_locator",
                line=1,
                fingerprint=loc.content_hash,
                strategy="label",
                value="submit",
                within=None,
                symbol=action["symbol"],
            )
            proposal = dict(
                build_id=b["build_id"],
                result_id=failure["result_id"],
                layer="L1",
                ops=[op],
                reason="test",
                candidate_sha256="2" * 64,
                usage=dict(prompt_tokens=2, completion_tokens=1, tool_steps=1, duration_ms=5),
            )
            ep = "ci/repair/attempts"
            assert (
                await c.post(ep, headers=auth, json=dict(proposal, ops=[dict(op, file="other.ts")]))
            ).status_code == 422
            item = (await c.post(ep, headers=auth, json=proposal)).raise_for_status().json()
            uri = ep + "/" + str(item["id"])
            verify = dict(
                passed=3,
                file_passed=True,
                invariant=True,
                covered=action["instances"],
                clean=True,
                cleanup_sha256="1" * 64,
                candidate_sha256="2" * 64,
            )
            for fields in [
                dict(covered=action["instances"][:1]),
                dict(clean=False),
                dict(candidate_sha256="3" * 64),
            ]:
                assert (
                    await c.patch(
                        uri,
                        headers=auth,
                        json=dict(status="verified", verify=dict(verify, **fields)),
                    )
                ).status_code == 409
            (
                await c.patch(uri, headers=auth, json=dict(status="verified", verify=verify))
            ).raise_for_status()
            assert (
                await c.patch(
                    uri,
                    headers=auth,
                    json=dict(status="pr_opened", pr_url="https://github.com/example/shop/pull/1"),
                )
            ).status_code == 409
            report = (await c.get(f"runs/{b['run_id']}/report")).raise_for_status().json()
            assert report["repairs"][0]["evidence"]["scope"]["path"] == loc.path
            cred = (
                (
                    await c.post(
                        root + "/tokens",
                        json=dict(name="pub", scopes=["ci:publish"], repository_id=rid),
                    )
                )
                .raise_for_status()
                .json()
            )
            headers = {"Authorization": "Bearer " + cred["token"]}
            route = f"ci/{url}/repairs/{item['id']}/publication"
            pub = dict(runner, action="publish", event="workflow_dispatch", run_number=3)
            proof = (
                (await c.post(route + "/claim", headers=headers, json=pub))
                .raise_for_status()
                .json()
            )
            event = dict(
                pub,
                number=7,
                head_branch=proof["head_branch"],
                head_sha="d" * 40,
                candidate_sha256="2" * 64,
                state="draft",
            )
            (await c.post(route + "/events", headers=headers, json=event)).raise_for_status()
            merged = dict(
                event,
                action="observe",
                state="merged",
                merge_sha="e" * 40,
                commit_sha="e" * 40,
                run_number=4,
                run_id=44,
                event="push",
            )
            assert (
                await c.post(route + "/events", headers=headers, json=merged)
            ).raise_for_status().json()["status"] == "merged"
            assert (
                await c.post(
                    route + "/events",
                    headers=headers,
                    json=dict(merged, group_id=gid, full_regression=True, ancestry="identical"),
                )
            ).status_code == 409

    asyncio.run(check())


def test_business_reference_dynamic_fallback():
    from types import SimpleNamespace

    from app.services.impact import select_tests

    test = symbol("browser/e2e/a.spec.ts", "buy")
    items = {test.key: dict(test.model_dump(), test_id=digest("test"))}
    path = "src/order.ts"
    snap = SimpleNamespace(
        id=1,
        framework="playwright",
        root="browser",
        commit_sha="a" * 40,
        issues=[],
        changes=dict(paths=[path], baseline="b" * 40),
    )
    note = SimpleNamespace(id=12, sid="1-" + test.key, content="git:" + path)

    def decide(stale=False, notes=(note,)):
        return select_tests(snap, items, items, notes, "b" * 40, set(), stale)

    assert decide().tests[0].reasons == ["note:12 git:src/order.ts"]
    assert decide(notes=[]).candidates == [path]
    assert decide(True).full
    items[test.key]["unresolved"] = ["factory"]
    assert decide().full
