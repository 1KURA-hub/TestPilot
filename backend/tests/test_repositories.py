import asyncio
from datetime import UTC, datetime, timedelta

from app.core.db import Session
from app.models import ApiToken, Repository, User
from sqlalchemy import delete
from test_v3 import account

BINDING = {
    "github_id": "439",
    "full_name": "example/shop",
    "default_branch": "main",
    "workflow": ".github/workflows/qa.yml",
}
API = {
    "root": "spec",
    "framework": "pytest",
    "workdir": "spec",
    "case_paths": ["spec/unit"],
    "discovery": ["test_*.py"],
    "reports": [{"format": "allure", "path": "spec/allure-results"}],
}
UI = {
    "root": "browser",
    "framework": "playwright",
    "workdir": "browser",
    "case_paths": ["browser/e2e"],
    "discovery": ["*.spec.ts"],
    "reports": [{"format": "playwright-json", "path": "browser/results.json"}],
}
PAYLOAD = {
    "github_id": "439",
    "branch": "main",
    "workflow": BINDING["workflow"],
    "event": "push",
    "commit_sha": "a" * 40,
    "run_number": 8,
    "attempt": 1,
    "description": {"version": 1, "roots": [API, UI], "workflows": [BINDING["workflow"]]},
}


async def credential(c, root, rid):
    token = (
        (
            await c.post(
                root + "/tokens", json={"name": "sync", "scopes": ["ci:sync"], "repository_id": rid}
            )
        )
        .raise_for_status()
        .json()
    )
    return token["id"], {"Authorization": "Bearer " + token["token"]}


def test_repository_inspection_and_unbind():
    async def check():
        async with account() as (c, root, _data, v3):
            path = root + "/repositories"
            first = (await c.post(path, json=BINDING)).raise_for_status().json()
            assert first["status"] == "waiting" and first["commit_sha"] is None
            rid = first["id"]
            detail = f"repositories/{rid}"
            inspect = f"ci/{detail}/inspect"
            assert (
                await c.post(path, json=dict(BINDING, full_name="renamed/org"))
            ).status_code == 409
            assert (await c.get(path)).json() == [first]
            assert (await c.post(inspect, json=PAYLOAD)).status_code == 401
            assert (await c.post(inspect, headers=v3, json=PAYLOAD)).status_code == 403
            tid, auth = await credential(c, root, rid)
            assert (await c.get("ci/runs/1", headers=auth)).status_code == 403
            assert (
                await c.post(f"ci/repositories/{rid + 1}/inspect", headers=auth, json=PAYLOAD)
            ).status_code == 403
            for change in [{"branch": "other"}, {"github_id": "45"}]:
                assert (
                    await c.post(inspect, headers=auth, json=dict(PAYLOAD, **change))
                ).status_code == 403
            for change in [
                {"commit_sha": "abc"},
                {"commit_sha": "0" * 40},
                {"event": "pull_request"},
                {"workflow": ".github/workflows/another.yml"},
                {"command": "run"},
                {"description": dict(PAYLOAD["description"], roots=[API, API])},
            ]:
                assert (
                    await c.post(inspect, headers=auth, json=dict(PAYLOAD, **change))
                ).status_code == 422
            result = (await c.post(inspect, headers=auth, json=PAYLOAD)).raise_for_status().json()
            assert result["status"] == "ready" and len(result["roots"]) == 2
            assert result["commit_sha"] == PAYLOAD["commit_sha"]
            assert (await c.post(inspect, headers=auth, json=PAYLOAD)).json() == result
            for change in [{"run_number": 7}, {"commit_sha": "b" * 40, "attempt": 2}]:
                assert (
                    await c.post(inspect, headers=auth, json=dict(PAYLOAD, **change))
                ).status_code == 409
            override = dict(API, cleanup="fixture", preview_environment="demo")
            updated = (await c.patch(detail, json={"roots": [override]})).raise_for_status().json()
            assert updated["roots"][0]["source"] == "manual"
            assert updated["roots"][1]["source"] == "detected"
            again = (
                (await c.post(inspect, headers=auth, json=dict(PAYLOAD, run_number=9)))
                .raise_for_status()
                .json()
            )
            assert again["roots"][0]["cleanup"] == "fixture"
            assert (await c.patch(detail, json={"roots": []})).json()["roots"] == result["roots"]
            assert (await c.delete(detail)).status_code == 204
            assert (await c.get(detail)).status_code == 404
            assert (await c.get(path)).json() == []
            assert (await c.post(inspect, headers=auth, json=PAYLOAD)).status_code == 401
            assert (await c.post(path, json=BINDING)).json()["id"] != rid
            async with Session() as db:
                assert (await db.get(Repository, rid)).inspection["run_number"] == 9
                assert (await db.get(ApiToken, tid)).revoked_at

    asyncio.run(check())


def test_project_and_credential_boundaries():
    async def check():
        async with account() as (c, root, data, _):
            path = root + "/repositories"
            for bad in [
                {"workflow": "echo ok"},
                {"roots": [API, API]},
                {"github_id": "0"},
                {"roots": [dict(API, root="../etc")]},
                {"roots": [dict(API, helper_paths=["/x"])]},
                {"roots": [dict(UI, workdir="a/../../b")]},
                {"command": "anything"},
            ]:
                assert (await c.post(path, json=dict(BINDING, **bad))).status_code == 422
            rid = (await c.post(path, json=BINDING)).json()["id"]
            detail = f"repositories/{rid}"
            inspect = f"ci/{detail}/inspect"
            for bad in [
                {"scopes": ["ci:sync"]},
                {"scopes": ["ci:run"], "repository_id": rid},
                {"scopes": ["ci:sync", "ci:report"], "repository_id": rid},
            ]:
                assert (
                    await c.post(root + "/tokens", json=dict(bad, name="bad"))
                ).status_code == 422
            tid, expired = await credential(c, root, rid)
            async with Session.begin() as db:
                token = await db.get(ApiToken, tid)
                token.expires_at = datetime.now(UTC) - timedelta(seconds=1)
            assert (await c.post(inspect, headers=expired, json=PAYLOAD)).status_code == 401
            _, auth = await credential(c, root, rid)
            other = (await c.post("projects", json={"name": "second"})).json()["project_id"]
            assert (await c.get(path)).status_code == 403
            assert (await c.post(path, json=BINDING)).status_code == 403
            assert (await c.get(detail)).status_code == 404
            assert (await c.patch(detail, json={"default_branch": "next"})).status_code == 404
            assert (await c.delete(detail)).status_code == 404
            assert (
                await c.post(
                    f"projects/{other}/tokens",
                    json={"name": "sync", "scopes": ["ci:sync"], "repository_id": rid},
                )
            ).status_code == 404
            other_id = (await c.post(f"projects/{other}/repositories", json=BINDING)).json()["id"]
            assert (
                await c.post(f"ci/repositories/{other_id}/inspect", headers=auth, json=PAYLOAD)
            ).status_code == 403
            assert (await c.post("auth/guest")).status_code == 410
            # Public read-only visitor cannot create or delete repositories.
            import httpx
            from app.core.config import settings
            from app.main import app

            old_public = settings.public_readonly_project_id
            settings.public_readonly_project_id = data["project_id"]
            try:
                async with httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1"
                ) as anon:
                    assert (await anon.post(path, json=BINDING)).status_code == 401
                    assert (await anon.delete(detail)).status_code == 401
            finally:
                settings.public_readonly_project_id = old_public

    asyncio.run(check())


def test_partial_and_failed_inspection():
    async def check():
        async with account() as (c, root, data, _):
            rid = (await c.post(root + "/repositories", json=BINDING)).json()["id"]
            _, headers = await credential(c, root, rid)
            detail = f"repositories/{rid}"
            for run, issues, status in [(1, ["scan_failed"], "failed"), (2, [], "partial")]:
                unknown = dict(API, framework="unknown", reports=[])
                payload = dict(
                    PAYLOAD,
                    run_number=run,
                    description=dict(PAYLOAD["description"], roots=[unknown], issues=issues),
                )
                response = await c.post(f"ci/{detail}/inspect", headers=headers, json=payload)
                assert response.raise_for_status().json()["status"] == status
            fixed = (await c.patch(detail, json={"roots": [API]})).json()
            assert fixed["status"] == "ready"
            reset = (await c.patch(detail, json={"default_branch": "develop"})).json()
            assert reset["status"] == "waiting" and reset["synced_at"] is None
            assert (
                await c.post(f"ci/{detail}/inspect", headers=headers, json=PAYLOAD)
            ).status_code == 403

    asyncio.run(check())
