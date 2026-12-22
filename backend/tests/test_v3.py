import asyncio
import io
import json
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from app.api.v1.projects import hash_password
from app.api.v1.suites import next_time
from app.core.config import settings
from app.core.db import Session
from app.main import app
from app.models import ApiToken, Channel, Delivery, Environment, User
from app.services.ci import unpack
from cryptography.fernet import Fernet
from fastapi import HTTPException
from sqlalchemy import delete, select


@asynccontextmanager
async def account():
    name = uuid4().hex
    login = {"username": name, "password": uuid4().hex}
    old = settings.app_secret
    settings.app_secret = Fernet.generate_key().decode()
    async with app.router.lifespan_context(app):
        async with Session.begin() as db:
            db.add(User(username=name, password_hash=hash_password(login["password"]), is_guest=False))
        try:
            transport = httpx.ASGITransport(app=app, client=(name, 1000))
            async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
                logged = (await c.post("auth/login", json=login)).raise_for_status().json()
                assert logged["project_id"] is None
                data = (await c.post("projects", json={"name": "one"})).raise_for_status().json()
                root = f"projects/{data['project_id']}"
                token = (
                    (
                        await c.post(
                            root + "/tokens",
                            json={"name": "ci", "scopes": ["ci:report", "ci:run", "ci:repair"]},
                        )
                    )
                    .raise_for_status()
                    .json()
                )
                yield c, root, data, {"Authorization": "Bearer " + token["token"]}
        finally:
            settings.app_secret = old
            async with Session.begin() as db:
                await db.execute(delete(User).filter_by(username=name))


def test_project_boundary():
    async def check():
        async with account() as (c, root, data, headers):
            env = {
                "name": "preview",
                "variables": [{"key": "key", "secret": True, "value": "sensitive"}],
                "base_url": data["settings"]["internal_target_base"],
            }
            saved = (await c.post(root + "/environments", json=env)).raise_for_status().json()
            assert saved["variables"][0]["value"] == "******"
            async with Session() as db:
                row = await db.get(Environment, saved["id"])
                assert "sensitive" not in str(row.variables)
                from app.core.environments import runtime
                from app.models import Project

                project = await runtime(db, await db.get(Project, data["project_id"]), saved["id"])
                assert project.variables["key"] == "sensitive"
            bad = dict(env, base_url="https://127.0.0.1")
            assert (await c.post(root + "/environments", json=bad)).status_code == 422
            assert (await c.post("projects", json={"name": "two"})).status_code == 200
            assert (await c.get(root + "/tokens")).status_code == 403
            assert (await c.delete(f"environments/{saved['id']}")).status_code == 404
            (await c.post(root + "/select")).raise_for_status()
            listing = (await c.get(root + "/tokens")).json()
            assert "token" not in listing[0] and "token_hash" not in listing[0]
            (await c.delete(f"tokens/{listing[0]['id']}")).raise_for_status()
            async with Session() as db:
                token = await db.get(ApiToken, listing[0]["id"])
                assert token.revoked_at and len(token.token_hash) == 64
            (await c.post("auth/logout")).raise_for_status()
            assert (await c.get("me", headers=headers)).status_code == 401

    asyncio.run(check())


def fixture():
    return json.loads((Path(__file__).parent / "fixtures/playwright/locator.json").read_text())


async def send(c, headers, data, key="demo", extra=None):
    meta = dict(repo="a/b", branch="main", commit_sha="abcdef1", external_run_id=key, **(extra or {}))
    return await c.post(
        "ci/builds",
        headers={**headers, "Idempotency-Key": key},
        data={"meta": json.dumps(meta)},
        files={"report": ("report.json", json.dumps(data))},
    )


def test_ci():
    async def check():
        async with account() as (c, root, data, h):
            raw = fixture()
            first, second = await asyncio.gather(send(c, h, raw), send(c, h, raw))
            assert sorted([first.status_code, second.status_code]) == [200, 201], first.text
            assert first.json() == second.json()
            res = first.json()
            assert res["gate"]["should_fail"] and res["summary"]["repairable"] == 2
            assert (await send(c, h, dict(raw, errors=[{}]))).status_code == 409
            path = f"runs/{res['run_id']}"
            info = (await c.get(path + "/report")).raise_for_status().json()
            assert len(info["results"]) == 2 and all(r["case_id"] is None for r in info["results"])
            assert (await c.get(path + "/report.md")).status_code == 200
            pub = (await c.get("public/reports/" + res["report_url"].split("/")[-1])).json()
            assert pub["ci"] is None and pub["results"][0]["error_message"] is None
            ctx = (
                (await c.get(f"ci/builds/{res['build_id']}/repair-context", headers=h))
                .raise_for_status()
                .json()
            )
            fail = ctx["failures"][0]
            op = dict(
                file="tests/" + fail["file"],
                op="replace_locator",
                line=1,
                fingerprint="a" * 64,
                strategy="label",
                value="test",
                within=None,
            )
            body = dict(
                build_id=res["build_id"],
                layer="L1",
                result_id=fail["result_id"],
                ops=[op],
                reason="test",
                usage=dict(prompt_tokens=1, completion_tokens=1, tool_steps=0, duration_ms=10),
            )
            endpoint = "ci/repair/attempts"
            assert (await c.post(endpoint, headers=h, json=dict(body, layer="L2"))).status_code == 422
            item = (await c.post(endpoint, headers=h, json=body)).raise_for_status().json()
            uri = endpoint + "/" + str(item["id"])
            assert (
                await c.patch(
                    uri,
                    headers=h,
                    json={
                        "status": "verified",
                        "verify": dict(passed=2, file_passed=True, invariant=True),
                    },
                )
            ).status_code == 409
            (await c.patch(uri, headers=h, json={"status": "verify_failed"})).raise_for_status()
            (
                await c.post(endpoint, headers=h, json=dict(body, layer="L2", parent_id=item["id"]))
            ).raise_for_status()
            assert len((await c.get(path + "/report")).json()["repairs"]) == 2
            limited = (await c.post(root + "/tokens", json=dict(name="read", scopes=["ci:run"]))).json()
            auth = {"Authorization": "Bearer " + limited["token"]}
            assert (await send(c, auth, raw)).status_code == 403
            (await c.delete("tokens/" + str(limited["id"]))).raise_for_status()
            assert (await send(c, auth, raw)).status_code == 401

    asyncio.run(check())


def test_flaky():
    async def check():
        async with account() as (c, root, data, h):
            raw = fixture()
            raw["suites"][0]["specs"] = raw["suites"][0]["specs"][:1]
            for i in range(5):
                report = json.loads(json.dumps(raw))
                row = report["suites"][0]["specs"][0]["tests"][0]["results"][-1]
                if i % 2 == 0:
                    row["status"] = "passed"
                response = (await send(c, h, report, str(i))).raise_for_status().json()
                assert response["gate"]["should_fail"] == (i % 2 != 0)
            listing = (await c.get(root + "/flaky")).raise_for_status().json()
            assert listing[0]["quarantined"] and listing[0]["flip_rate"] == 1
            key = dict(test_key=listing[0]["test_key"])
            out = (await send(c, h, raw, "6")).json()
            assert not out["gate"]["should_fail"] and out["summary"]["quarantined_failed"] == 1
            assert not out["failures"][0]["triage"]["repairable"]
            test = raw["suites"][0]["specs"][0]["tests"][0]
            test["results"] = [dict(status="passed", retry=0, duration=1)]
            for i in range(10):
                (await send(c, h, raw, "pass" + str(i))).raise_for_status()
                assert (await c.get(root + "/flaky")).json()[0]["quarantined"] == (i < 9)
            assert (await c.post(root + "/flaky/quarantine", json=key)).json()["source"] == "manual"
            assert not (await c.post(root + "/flaky/release", json=key)).json()["quarantined"]

    asyncio.run(check())


def test_archives_and_schedule(tmp_path):
    for path in ("../escape.png", "/bad.md", "test.py"):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            archive.writestr(path, "blocked")
        with pytest.raises(HTTPException):
            unpack(buf.getvalue(), tmp_path)
    assert next_time("0 1 * * *", "Asia/Shanghai")
    with pytest.raises(HTTPException):
        next_time("*/5 * * * *", "Asia/Shanghai")


def test_delivery_retries_and_signature(monkeypatch):
    import hashlib
    import hmac
    from datetime import datetime, timezone

    from app.core.environments import encrypt
    from app.services import notifications

    async def check():
        async with account() as (c, root, data, headers):
            seen = []

            async def unavailable(client, method, url, content, headers, **kwargs):
                expected = hmac.new(b"test-signing-key", content, hashlib.sha256).hexdigest()
                assert headers["X-AITP-Signature"] == "sha256=" + expected
                seen.append(headers["X-AITP-Delivery"])
                raise httpx.ConnectError("unavailable")

            monkeypatch.setattr(notifications, "pinned", unavailable)
            pid = data["project_id"]
            async with Session.begin() as db:
                db.add(
                    Channel(
                        project_id=pid,
                        url_enc=encrypt("https://example.org/hook"),
                        secret_enc=encrypt("test-signing-key"),
                        enabled=True,
                    )
                )
                await db.flush()
                await notifications.notify(db, pid, "test", {"event": "ci.failed"})
            for retry in (1, 5, 15, 0):
                await notifications.deliver({})
                async with Session.begin() as db:
                    delivery = await db.scalar(select(Delivery).filter_by(project_id=pid))
                    now = datetime.now(timezone.utc)
                    if retry:
                        assert retry * 60 - 5 < (delivery.next_at - now).total_seconds() <= retry * 60
                        delivery.next_at = now
                    else:
                        assert delivery.status == "failed" and delivery.attempts == 4
            assert len(seen) == 4 and len(set(seen)) == 1

    asyncio.run(check())


def test_formal_projects_cannot_execute_dsl():
    from app.models import TestCase, TestRun, Suite
    from app.engine.runner import execute_run

    async def check():
        async with account() as (c, root, data, h):
            pid = data["project_id"]
            assert (await c.post("projects", json={"name":"bad","from_template":True})).status_code == 403
            for path in [root+"/cases",root+"/suites",root+"/target/faults","cases/1",
                         "cases/1/revisions","cases/1/datasets","selections/1"]:
                assert (await c.get(path)).status_code == 410, path
            for path in [root+"/runs",root+"/cases/generate",root+"/selections","cases/confirm",
                         "cases/1/datasets/generate","heals/1/apply","heals/1/reject"]:
                assert (await c.post(path,json={"case_ids":[1]})).status_code == 410, path
            assert (await c.post(root+"/suites",json={})).status_code == 405
            assert (await c.post("ci/runs",headers=h,json={"suite":"smoke"})).status_code == 404
            async with Session.begin() as db:
                for model in [TestCase,Suite,TestRun]:
                    assert not await db.scalar(select(model.id).filter_by(project_id=pid))
                stale = TestRun(project_id=pid,status="queued",case_ids=[1],options={},
                                trigger="schedule",env_snapshot={})
                db.add(stale)
                await db.flush()
                rid = stale.id
            await execute_run({},rid)
            async with Session() as db:
                row = await db.get(TestRun,rid)
                assert row.status == "error" and row.started_at is None and row.finished_at

    asyncio.run(check())


def test_private_attachments(monkeypatch, tmp_path):
    import os

    from app.api.v1 import repair
    from app.services import ci, notifications

    async def check():
        for module in (ci, notifications, repair):
            monkeypatch.setattr(module, "ROOT", tmp_path)
        async with account() as (c, root, data, h):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("folder/error-context.md", "secret")
            meta = dict(repo="owner/demo", commit_sha="a" * 40, branch="main", external_run_id="test")
            result = (
                (
                    await c.post(
                        "ci/builds",
                        headers={**h, "Idempotency-Key": "attachments"},
                        files={
                            "report": ("test.json", json.dumps(fixture())),
                            "artifacts": ("evidence.zip", buf.getvalue()),
                            "meta": ("meta.json", json.dumps(meta)),
                        },
                    )
                )
                .raise_for_status()
                .json()
            )
            path = f"runs/{result['run_id']}"
            report = (await c.get(path + "/report")).json()
            key = next(iter(report["ci"]["files"]))
            download = path + "/artifacts/" + key
            assert (await c.get(download)).text == "secret"
            # Read-only public showcase visitor must be denied private CI attachments (401)
            monkeypatch.setattr(settings, "public_readonly_project_id", data["project_id"])
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1"
            ) as anon:
                me = (await anon.get("me")).raise_for_status().json()
                assert me["readonly"] is True and me["project_id"] == data["project_id"]
                assert (await anon.get(download)).status_code == 401
            monkeypatch.setattr(settings, "public_readonly_project_id", None)
            (await c.post("projects", json={"name": "different"})).raise_for_status()
            assert (await c.get(download)).status_code == 403
            (await c.post(root + "/select")).raise_for_status()
            os.utime(tmp_path / str(result["build_id"]), (0, 0))
            await notifications.clean_ci({})
            assert (await c.get(download)).status_code == 410

    asyncio.run(check())


def test_guest_restrictions_and_token_expiry(monkeypatch):
    from datetime import datetime, timedelta, timezone

    async def check():
        async with account() as (c, root, data, h):
            async with Session.begin() as db:
                token = await db.scalar(select(ApiToken).filter_by(project_id=data["project_id"]))
                token.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
            assert (await send(c, h, fixture())).status_code == 401
            # Legacy guest sandbox endpoint is retired.
            retired = await c.post("auth/guest")
            assert retired.status_code == 410
            # Read-only public visitor cannot access management or write endpoints.
            monkeypatch.setattr(settings, "public_readonly_project_id", data["project_id"])
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1"
            ) as anon:
                assert (await anon.get("me")).raise_for_status().json()["readonly"] is True
                assert (await anon.get(root + "/tokens")).status_code == 401
                assert (await anon.get(root + "/environments")).status_code == 401
                assert (await anon.get(root + "/webhook")).status_code == 401
                assert (
                    await anon.post(
                        root + "/environments", json=dict(name="test", base_url="https://example.org")
                    )
                ).status_code == 401
                assert (
                    await anon.post(root + "/flaky/quarantine", json={"test_key": "case:1"})
                ).status_code == 401
                assert (await anon.post(root + "/select")).status_code == 401
                assert (
                    await anon.post(
                        root + "/suites",
                        json=dict(name="test", case_ids=[1], environment_id=1, schedule_cron="0 1 * * *"),
                    )
                ).status_code == 405

    asyncio.run(check())


def test_no_repair_without_consistent_evidence():
    import base64

    async def check():
        async with account() as (c, root, data, h):
            for i, expected in enumerate(("code_bug", "env_timeout", "unknown", "unknown")):
                raw = fixture()
                raw["suites"][0]["specs"] = raw["suites"][0]["specs"][:1]
                trial = raw["suites"][0]["specs"][0]["tests"][0]["results"]
                if i < 2:
                    trial[0]["attachments"][0]["body"] = base64.b64encode(
                        json.dumps(
                            dict(
                                statuses=[500 if i == 0 else 503],
                                failed=False,
                                slow=False,
                                target_present=True,
                            )
                        ).encode()
                    ).decode()
                elif i == 2:
                    trial.pop()
                else:
                    trial[0]["attachments"] = []
                res = (await send(c, h, raw, "bad" + str(i))).raise_for_status().json()
                fail = res["failures"][0]
                assert fail["triage"] == dict(category=expected, repairable=False)
                body = dict(
                    build_id=res["build_id"],
                    layer="L1",
                    result_id=fail["result_id"],
                    ops=[],
                    reason="should reject",
                    usage=dict(prompt_tokens=0, completion_tokens=0, tool_steps=0, duration_ms=0),
                )
                assert (await c.post("ci/repair/attempts", headers=h, json=body)).status_code == 422

    asyncio.run(check())


def test_formal_project_share_only_exposes_summary():
    async def check():
        from app.models import Project
        from app.core.security import clone

        async with account() as (client, _, user, _):
            # Reproduce a historical pre-migration project without reopening template creation.
            async with Session.begin() as db:
                pid = user["project_id"]
                await db.execute(delete(Environment).filter_by(project_id=pid))
                template = await db.scalar(select(Project.id).filter_by(is_template=True))
                await clone(db, template, pid)
            runs = (await client.get(f"projects/{user['project_id']}/runs")).raise_for_status().json()
            sample = next(row for row in runs if row["trigger"] == "regression")
            private = (await client.get(f"runs/{sample['id']}/report")).raise_for_status().json()
            public = f"public/reports/{sample['report_token']}"
            shared = (await client.get(public)).raise_for_status().json()
            summary = (await client.get(public + ".md")).raise_for_status().text
            assert private["heals"] and private["selection"]
            assert not shared["heals"] and not shared["selection"]
            assert shared["overview"] == private["overview"]
            for row in shared["results"]:
                assert row["case_id"] is None and row["data_row"] is None
                assert not row["screenshot"] and not row["error_message"] and not row["test_key"]
            assert all(row["title"] not in summary for row in private["results"])
            assert all(
                not item["related_chunks"] and not item["suggestion"]
                for item in shared["analysis"]["clusters"]
            )

    asyncio.run(check())
