import asyncio
from uuid import uuid4

import httpx
import jwt
import pytest
from app.api.v1 import devflow
from app.main import app


def test_public_cloud_admission_and_results(monkeypatch):
    async def check():
        key = "test:devflow:" + uuid4().hex
        monkeypatch.setattr(devflow, "KEY", key)
        redis = devflow.redis
        url = "/api/v1/devflow"
        async with app.router.lifespan_context(app), httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as c:
            try:
                assert (await c.get(url)).json()["status"] == "idle"
                assert (await c.post(url)).status_code == 403
                headers = {"X-AITP-Action": "devflow"}
                assert (await c.post(url, headers={**headers,"Origin":"https://other.test"})).status_code == 403
                assert (await c.post(url, headers=headers)).status_code == 503
                assert await redis.set("devflow:online","test",nx=True,ex=30)
                pending = await asyncio.gather(*(c.post(url, headers=headers) for _ in range(4)))
                assert {r.status_code for r in pending} == {202}
                assert len({r.json()["id"] for r in pending}) == 1
                assert pending[0].json()["status"] == "queued"
                await redis.hset(key,mapping={"sha":"a"*40, "status":"running"})
                body = dict(
                    checks={job:"success" for job in ["unit-build","api-tests","e2e"]},
                    rows=[dict(kind=k, name="test", status="passed", duration_ms=5) for k in ["api","ui"]],
                )
                async def send():
                    return await c.post(url+"/report", json=body, headers={"Authorization":"Bearer abc"})

                assert (await send()).status_code == 403
                claims = {"sha":"b"*40,"run_id":"42"}
                monkeypatch.setattr(devflow,"verify",lambda token: claims)
                assert (await send()).status_code == 409
                claims["sha"] = "a"*40
                assert (await send()).status_code == 204
                assert (await send()).status_code == 204
                assert (await c.get(url)).json()["status"] == "passed"
                assert (await c.post(url, headers=headers)).status_code == 429
                claims["run_id"] = "43"
                assert (await send()).status_code == 409
                await redis.hset(key,"status","running")
                body["rows"].pop()
                assert (await send()).status_code == 204
                assert (await c.get(url)).json()["status"] == "failed"
            finally:
                await redis.delete(key)
                if await redis.get("devflow:online") == "test":
                    await redis.delete("devflow:online")

    asyncio.run(check())


def test_github_identity_scope(monkeypatch):
    claims = dict(repository_id="1462445787",repository=devflow.REPO,
                  ref=devflow.REF,event_name="push",
                  workflow_ref=f"{devflow.REPO}/.github/workflows/quality.yml@{devflow.REF}",
                  run_id="123")
    monkeypatch.setattr(devflow.JWKS,"get_signing_key_from_jwt",lambda _: type("Key",(),{"key":"k"}))
    monkeypatch.setattr(jwt,"decode",lambda *args,**kwargs: claims)
    assert devflow.verify("token") == claims
    for field in list(claims):
        old = claims[field]
        claims[field] = "unexpected"
        with pytest.raises(jwt.InvalidTokenError):
            devflow.verify("token")
        claims[field] = old
