import asyncio
import secrets
from datetime import UTC, datetime, timedelta

import pytest
from aitp_protocol.generation import Evidence
from aitp_protocol.snapshot import Symbol
from app.core.config import settings
from app.core.db import Session
from app.models.git import GenerationAttempt
from sqlalchemy import update
from test_scenarios import API, BINDING, setup
from test_v3 import account


def evidence():
    passed = {
        "exit_code": 0,
        "collected": 1,
        "passed": 1,
        "skipped": 0,
        "retries": 0,
        "failure": None,
    }
    return {
        "diff": {
            "fixture": "client",
            "method": "lookup",
            "parameters": ["material"],
            "expected_status": 404,
            "selection": "reviewed",
        },
        "candidate_sha256": "1" * 64,
        "artifact_sha256": "2" * 64,
        "added_lines": 10,
        "collection": dict(passed, passed=0),
        "project_exit_code": 0,
        "targets": [passed.copy() for _ in range(3)],
        "regression": passed,
        "counterexample": dict(passed, passed=0, exit_code=1, failure="assertion"),
        "interruption": None,
        "registered_count": 1,
        "cleanup": [
            {"kind": "environment", "resource_hash": "3" * 64, "removed": True, "residue": "absent"}
        ],
    }


@pytest.mark.parametrize(
    "field,change",
    [
        ("collection", {"collected": 0}),
        ("collection", {"collected": 2}),
        ("regression", {"skipped": 1}),
        ("targets", {"retries": 1}),
        ("counterexample", {"failure": None}),
        ("cleanup", {"removed": False}),
        ("cleanup", {"residue": "unknown"}),
        ("cleanup", {"residue": "present"}),
        ("targets", {"failure": "assertion", "exit_code": 1, "passed": 0}),
    ],
)
def test_gate(field, change):
    data = evidence()
    assert Evidence(**data).verdict() == "verified"
    value = data[field]
    (value[0] if isinstance(value, list) else value).update(change)
    assert Evidence(**data).verdict() in {"blocked", "cleanup_blocked", "assertion_failed"}


def test_incomplete_resource_evidence():
    data = dict(evidence(), registered_count=2)
    assert Evidence(**data).verdict() == "cleanup_blocked"
    data["cleanup"].insert(0, dict(data["cleanup"][0], kind="item"))
    assert Evidence(**data).verdict() == "cleanup_blocked"
    data["cleanup"][0]["resource_hash"] = "4" * 64
    assert Evidence(**data).verdict() == "verified"


def test_protocol(monkeypatch):
    # Concurrent session checks must not reuse the dev signing-key pool across asyncio.run loops.
    monkeypatch.setattr(settings, "jwt_secret", secrets.token_hex(32))

    async def check():
        async with account() as (c, project, _, project_token):
            helper = Symbol(
                path="spec/unit/conftest.py",
                scope="spec/unit",
                line=1,
                kind="fixture",
                name="client",
                signature="()",
                content_hash="b" * 64,
            )
            client = helper.model_copy(update={"kind": "class", "name": "Inventory"})
            method = helper.model_copy(
                update={
                    "kind": "method",
                    "name": "Inventory.lookup",
                    "signature": "(self, material)",
                }
            )
            regression = helper.model_copy(
                update={
                    "kind": "test",
                    "name": "test_lookup",
                    "path": "spec/unit/test_old.py",
                    "dependencies": [helper.key],
                }
            )
            base, snap, publish = await setup(
                c,
                project,
                dict(API, cleanup="read_only"),
                [s.model_dump() for s in (helper, client, method, regression)],
            )
            rid = int(base.split("/")[1])
            (
                await c.post(
                    base + "knowledge/notes",
                    json={
                        "sid": f"{snap}-{regression.key}",
                        "content": "操作=查询；条件=匿名；输入=已知；预期=200",
                    },
                )
            ).raise_for_status()
            design = {
                "goal": "库存",
                "operation": "查询",
                "condition": "匿名",
                "partition": "边界",
                "preconditions": [],
                "expectations": [{"expected": "404", "source": "request"}],
                "symbol_ids": [f"{snap}-{s.key}" for s in (helper, client, method)],
                "cleanup": "只读",
                "gaps": [],
            }
            request = {
                "root": "spec",
                "framework": "pytest",
                "target_path": "spec/unit/test_read.py",
                "kind": "api",
                "commit_sha": "1" * 40,
                "requirement": "库存查询返回404",
                "design": design,
            }
            row = (await c.post(base + "scenarios", json=request)).raise_for_status().json()
            url = f"scenarios/{row['id']}"
            (
                await c.post(url + "/review", json={"version": 1, "action": "confirm"})
            ).raise_for_status()
            path = url + "/generations"
            assert (await c.get(path)).json()["reasons"] == ["native_generation_not_authorized"]
            assert (await c.post(path, json={"version": 2})).status_code == 403
            token = {"name": "generation", "scopes": ["ci:generate"]}
            for invalid in (
                token,
                dict(token, repository_id=rid, scopes=["ci:generate", "ci:sync"]),
            ):
                assert (await c.post(project + "/tokens", json=invalid)).status_code == 422
            raw = (
                (await c.post(project + "/tokens", json=dict(token, repository_id=rid)))
                .raise_for_status()
                .json()
            )
            auth = {"Authorization": "Bearer " + raw["token"]}
            row = (await c.post(base + "scenarios", json=request)).raise_for_status().json()
            url = f"scenarios/{row['id']}"
            path = url + "/generations"
            native = {
                "fixture": f"{snap}-{helper.key}",
                "client": f"{snap}-{client.key}",
                "method": f"{snap}-{method.key}",
                "regression": f"{snap}-{regression.key}",
                "receiver": "fixture",
                "arguments": {"material": "silver"},
                "expected_status": 404,
            }
            review = {"version": 1, "action": "confirm", "native": native}
            assert (
                await c.post(
                    url + "/review", json=dict(review, native=dict(native, expected_status=200))
                )
            ).status_code == 409
            (await c.post(url + "/review", json=review)).raise_for_status()
            assert (await c.get(path)).json()["enabled"]
            assert (await c.post(path, json={"version": 1})).status_code == 409
            tasks = await asyncio.gather(*(c.post(path, json={"version": 2}) for _ in range(2)))
            task = tasks[0].raise_for_status().json()
            assert task == tasks[1].raise_for_status().json()
            gid = task["id"]
            resource = f"generations/{gid}"
            ci = "ci/" + base + "generations/"
            claim = {
                "github_id": BINDING["github_id"],
                "workflow": BINDING["workflow"],
                "branch": "main",
                "event": "workflow_dispatch",
                "run_id": 123,
                "commit_sha": "1" * 40,
                "generation_id": gid,
                "attempt": 1,
            }

            async def send(endpoint, **data):
                return await c.post(ci + endpoint, headers=auth, json=data)

            assert (
                await c.post(ci + "claim", headers=project_token, json=claim)
            ).status_code == 403
            assert (await send("claim", **dict(claim, branch="other"))).status_code == 403
            assert (await send("claim", **dict(claim, commit_sha="2" * 40))).status_code == 409
            first = (await send("claim", **claim)).raise_for_status().json()
            assert (await send("claim", **claim)).status_code == 409
            lease = dict(claim, lease=first["lease"])
            renew = f"{gid}/renew"
            report = f"{gid}/report"
            (await send(renew, **lease, phase="checking")).raise_for_status()
            assert (await send(renew, **lease, phase="collecting")).status_code == 409
            assert first["lease"] not in (await c.get(resource)).text
            async with Session.begin() as db:
                await db.execute(
                    update(GenerationAttempt)
                    .filter_by(generation_id=gid)
                    .values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
                )
            assert (await send(report, **lease, evidence=evidence())).status_code == 409
            assert (await send(renew, **lease, phase="cleanup")).status_code == 409
            for _ in range(2):
                res = (
                    (await c.post(resource + "/retry", json={"attempt": 1}))
                    .raise_for_status()
                    .json()
                )
                assert [x["status"] for x in res["attempts"]] == ["expired", "waiting"]
            claim.update(attempt=2, run_id=124)
            second = (await send("claim", **claim)).raise_for_status().json()
            assert (await send(report, **lease, evidence=evidence())).status_code == 409
            lease = dict(claim, lease=second["lease"])
            wrong = evidence()
            wrong["diff"]["expected_status"] = 200
            assert (await send(report, **lease, evidence=wrong)).status_code == 409
            (await send(renew, **lease, phase="cleanup")).raise_for_status()
            for _ in range(2):
                result = (
                    (await send(report, **lease, evidence=evidence())).raise_for_status().json()
                )
                assert result["attempts"][-1]["status"] == "verified"
            assert (
                await send(report, **lease, evidence=dict(evidence(), cleanup=[]))
            ).status_code == 409
            assert (await c.post(resource + "/retry", json={"attempt": 2})).status_code == 409
            (
                await c.post(
                    url + "/review", json={"version": 2, "action": "edit", "design": design}
                )
            ).raise_for_status()
            assert (await c.get(resource)).json()["stale"]
            assert (await send(report, **lease, evidence=evidence())).status_code == 409
            await publish(2)
            assert "stale" in (await c.get(path)).json()["reasons"]
            await c.post("projects", json={"name": "other"})
            assert (await c.get(resource)).status_code == 404

    asyncio.run(check())


@pytest.mark.parametrize(
    "fault", ["partial", "startup", "missing", "residue", "typecheck", "counterexample", "retries"]
)
def test_ui_evidence(fault):
    data = evidence()
    data["diff"] = {"intent_sha256": "a" * 64, "method": "1-" + "b" * 64, "tracked": True}
    data["ui"] = [
        {
            "phase": p,
            "report_sha256": str(i) * 64,
            "residue": "absent",
            "failure_step": "assertion" if i == 5 else None,
        }
        for i, p in enumerate(
            ["collecting", "validating", "validating", "validating", "regression", "counterexample"]
        )
    ]
    assert Evidence(**data).verdict() == "verified"
    if fault == "partial":
        data["regression"]["passed"] = 0
    elif fault == "startup":
        data["ui"][1]["failure_step"] = "preview"
    elif fault == "missing":
        data["ui"].pop(1)
    elif fault == "residue":
        data["ui"][-1]["residue"] = "present"
        assert Evidence(**data).verdict() == "cleanup_blocked"
    elif fault == "typecheck":
        data["project_exit_code"] = 2
    elif fault == "counterexample":
        data["ui"][-1]["failure_step"] = "action"
    else:
        data["targets"][2]["retries"] = 1
    assert Evidence(**data).verdict() != "verified"
