import asyncio
import io
import json
import zipfile

from app.core.db import Session
from app.models import Channel, Delivery
from app.services import ci
from sqlalchemy import select
from test_repositories import API, BINDING, UI, credential
from test_v3 import account, fixture, send

META = {
    "repo": BINDING["full_name"],
    "branch": "main",
    "commit_sha": "a" * 40,
    "external_run_id": "42",
}
API_JOB = {"root": "spec", "job": "unit", "format": "allure"}
UI_JOB = {"root": "browser", "job": "browser", "format": "playwright-json", "matrix": {"os": "mac"}}


def attempt(status="passed", key="b", **kwargs):
    data = {
        "name": "test_units",
        "full_name": "unit.test_stock#test_units",
        "identity": key * 64,
        "duration": 3,
        "status": status,
        "start": 1,
        "steps": [],
        "parameters": ["qty"],
        "befores": [],
        "afters": [],
    }
    return dict(data, **kwargs)


async def register(c, root, auth, jobs):
    rid = (
        (await c.post(root + "/repositories", json=dict(BINDING, roots=[API, UI])))
        .raise_for_status()
        .json()["id"]
    )
    path = f"repositories/{rid}/build-config"
    assert (await c.put(path, json={"jobs": [jobs[0], jobs[0]]})).status_code == 422
    configured = (await c.put(path, json={"jobs": jobs})).raise_for_status().json()
    assert (await c.get(path)).json() == configured
    data = dict(META, repository_id=rid)
    first = (await c.post("ci/build-groups", headers=auth, json=data)).raise_for_status().json()
    assert first["status"] == "collecting" and first["missing"] == configured["jobs"]
    assert (await c.post("ci/build-groups", headers=auth, json=data)).json() == first
    assert (
        await c.post("ci/build-groups", headers=auth, json=dict(data, branch="other"))
    ).status_code == 409
    return rid, first["id"]


async def upload(c, auth, gid, job, data, key, archive=None, **extra):
    fields = dict(
        META, group_id=gid, exit_code=0, original_report_url="https://example.com/private"
    )
    fields.update({k: v for k, v in job.items() if k != "root"})
    fields.update(extra)
    files = {"report": ("report.json", json.dumps(data))}
    if archive:
        files["artifacts"] = ("files.zip", archive)
    return await c.post(
        "ci/builds",
        headers={**auth, "Idempotency-Key": key},
        data={"meta": json.dumps(fields)},
        files=files,
    )


def test_group_order_replay_and_gate(monkeypatch):
    async def check():
        async with account() as (c, root, info, auth):
            rid, gid = await register(c, root, auth, [API_JOB, UI_JOB, dict(UI_JOB, shard=2)])
            path = f"build-groups/{gid}"
            final = f"ci/{path}/finalize"
            async with Session.begin() as db:
                db.add(
                    Channel(
                        project_id=info["project_id"],
                        enabled=True,
                        url_enc="unused",
                        secret_enc="unused",
                    )
                )
            raw = fixture()
            assert (
                await upload(c, auth, gid, UI_JOB, raw, "bad", commit_sha="b" * 40)
            ).status_code == 409
            assert (
                await upload(
                    c, auth, gid, UI_JOB, {"attempts": [attempt()]}, "other", format="allure"
                )
            ).status_code == 409
            one, two = await asyncio.gather(
                *(upload(c, auth, gid, UI_JOB, raw, "u", shard=2) for _ in range(2))
            )
            assert sorted([one.status_code, two.status_code]) == [200, 201], one.text
            assert one.json() == two.json()
            assert (
                await upload(c, auth, gid, UI_JOB, dict(raw, errors=[{}]), "alternate", shard=2)
            ).status_code == 409
            assert (await upload(c, auth, gid, UI_JOB, raw, "u", shard=1)).status_code == 409
            assert (await upload(c, auth, gid, UI_JOB, raw, "u1")).status_code == 201
            result = {"attempts": [attempt("failed"), attempt(start=2), attempt(key="c")]}
            (await upload(c, auth, gid, API_JOB, result, "a")).raise_for_status()
            assert (await c.get(path)).json()["status"] == "collecting"
            async with Session() as db:
                assert not await db.scalar(
                    select(Delivery).filter_by(project_id=info["project_id"])
                )
            responses = await asyncio.gather(
                *(c.post(final, headers=auth, json={}) for _ in range(2))
            )
            group = responses[0].raise_for_status().json()
            assert group == responses[1].json() == (await c.get(path)).json()
            assert group["status"] == "failed" and group["reasons"] == ["test_failed"]
            assert not group["missing"] and group["summary"]["total"] == 6
            assert (
                group["jobs"][0]["summary"]["flaky"] == group["jobs"][0]["summary"]["retries"] == 1
            )
            assert group["summary"]["repairable"] == 4
            assert (
                await c.post(final, headers=auth, json={"interrupted": True})
            ).status_code == 409
            assert (await upload(c, auth, gid, API_JOB, result, "a")).status_code == 200
            async with Session() as db:
                deliveries = list(
                    await db.scalars(select(Delivery).filter_by(project_id=info["project_id"]))
                )
                assert [d.event_key for d in deliveries] == [f"group:{gid}"]
            assert (await c.get(root + "/build-groups?branch=main&commit_sha=aaaa")).json() == [
                group
            ]
            assert (await c.get(root + "/build-groups?branch=no")).json() == []
            (await c.post("projects", json={"name": "other"})).raise_for_status()
            assert (await c.get(path)).status_code == 404
            assert (await c.get(f"repositories/{rid}/build-config")).status_code == 404

    asyncio.run(check())


def test_group_incomplete_and_single_job():
    async def check():
        async with account() as (c, root, _, auth):
            rid, gid = await register(c, root, auth, [API_JOB])
            cases = [
                (None, 0, {}, ["missing_job"]),
                ([attempt("skipped")], 0, {}, ["all_skipped"]),
                ([attempt()], 7, {}, ["nonzero_exit"]),
                ([attempt()], 0, {"interrupted": True}, ["interrupted"]),
                ([attempt()], 0, {"runner_failed": True}, ["runner_failed"]),
                ([], 0, {}, ["empty_report"]),
                ([attempt("unknown")], 0, {}, ["execution_error"]),
                ([attempt("broken")], 0, {}, ["execution_error"]),
                ([attempt()], 0, {}, []),
            ]
            for i, (rows, code, signals, reasons) in enumerate(cases, 1):
                group = (
                    (
                        await c.post(
                            "ci/build-groups",
                            headers=auth,
                            json=dict(META, repository_id=rid, attempt=i),
                        )
                    )
                    .raise_for_status()
                    .json()
                )
                gid = group["id"]
                if rows is not None:
                    (
                        await upload(
                            c,
                            auth,
                            gid,
                            API_JOB,
                            {"attempts": rows},
                            str(i),
                            exit_code=code,
                            attempt=i,
                        )
                    ).raise_for_status()
                done = (
                    (await c.post(f"ci/build-groups/{gid}/finalize", headers=auth, json=signals))
                    .raise_for_status()
                    .json()
                )
                assert done["reasons"] == reasons and done["status"] == (
                    "failed" if reasons else "passed"
                )
                if rows is None:
                    assert (
                        await upload(c, auth, gid, API_JOB, {"attempts": [attempt()]}, "late")
                    ).status_code == 409
            assert (await send(c, auth, fixture(), "legacy")).status_code == 201

    asyncio.run(check())


def test_cleanup_failure_private_artifacts_and_git(tmp_path, monkeypatch):
    monkeypatch.setattr(ci, "ROOT", tmp_path)

    async def check():
        async with account() as (c, root, _, auth):
            rid, gid = await register(c, root, auth, [API_JOB])
            _, sync = await credential(c, root, rid)
            snapshot = {
                "version": 1,
                "github_id": BINDING["github_id"],
                "workflow": BINDING["workflow"],
                "branch": "main",
                "commit_sha": META["commit_sha"],
                "root": "spec",
                "framework": "pytest",
                "part": 0,
                "total": 1,
                "attempt": 1,
                "run_number": 1,
                "items": [
                    {
                        "kind": "test",
                        "name": "test_units",
                        "path": "spec/unit/test_stock.py",
                        "line": 7,
                        "scope": "spec/unit",
                        "signature": "()",
                        "content_hash": "d" * 64,
                    }
                ],
            }
            (
                await c.post(f"ci/repositories/{rid}/snapshots", json=snapshot, headers=sync)
            ).raise_for_status()
            archive = io.BytesIO()
            from aitp_protocol.snapshot import digest

            name = digest("evidence") + ".md"
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr(name, "evidence")
            hook = {
                "name": "cleanup",
                "duration": 2,
                "status": "broken",
                "error": "token=hidden",
                "attachments": [name],
            }
            result = {
                "attempts": [
                    attempt(afters=[hook]),
                    attempt(start=2),
                    attempt(key="e", befores=[hook]),
                ]
            }
            res = (
                (await upload(c, auth, gid, API_JOB, result, "a", archive.getvalue()))
                .raise_for_status()
                .json()
            )
            report = f"runs/{res['run_id']}"
            detail = (await c.get(report + "/report")).raise_for_status().json()
            assert detail["overview"]["failed"] == 2
            for row, phase in zip(detail["results"], ["teardown", "setup"], strict=True):
                item = (await c.get(report + f"/results/{row['id']}")).raise_for_status().json()
                assert item["external_meta"]["failure_phase"] == phase
                assert item["external_meta"]["git_test"]["source_url"].endswith("test_stock.py#L7")
                assert "hidden" not in str(item)
            final = (await c.post(f"ci/build-groups/{gid}/finalize", headers=auth, json={})).json()
            assert final["reasons"] == ["execution_error", "teardown_failed"]
            (fid,) = detail["ci"]["files"]
            attachment = report + "/artifacts/" + fid
            assert (await c.get(attachment)).content == b"evidence"
            public = (
                await c.get("public/reports/" + res["report_url"].split("/")[-1])
            ).raise_for_status()
            assert all(
                x not in public.text for x in (fid, "example.com", "test_units", "test_stock")
            )
            (await c.post("projects", json={"name": "other"})).raise_for_status()
            assert (await c.get(attachment)).status_code == 403
            c.cookies.clear()
            assert (await c.get(attachment, headers=auth)).status_code == 401

    asyncio.run(check())
