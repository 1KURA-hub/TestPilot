"""Public, fixed-scope GitHub Actions demo. No visitor-controlled executable input."""
import asyncio
import time
from typing import Literal
from uuid import uuid4

import jwt
from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.core.config import settings
from app.core.redis import redis

router = APIRouter(prefix="/devflow", tags=["devflow"])
ISSUER = "https://token.actions.githubusercontent.com"
REF = "refs/heads/codex/aitp-cloud"
REPO = "1KURA-hub/devflow-test"
KEY = "devflow:current"
JWKS = jwt.PyJWKClient(ISSUER + "/.well-known/jwks", timeout=5)


class CaseOutcome(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["api", "ui"]
    name: str = Field(min_length=1, max_length=300)
    status: Literal["passed", "failed", "skipped"]
    duration_ms: int = Field(ge=0, le=3600000)


class DevFlowReport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    checks: dict[Literal["api-tests", "unit-build", "e2e"],
                 Literal["success", "failure", "cancelled", "skipped"]]
    rows: list[CaseOutcome] = Field(max_length=500)


class DevFlowRun(BaseModel):
    status: Literal["idle", "queued", "running", "passed", "failed", "timeout", "dispatch_error"]
    id: str | None = None
    sha: str | None = None
    created: int = 0
    github_run: str | None = None
    report: DevFlowReport | None = None


def verify(token):
    claims = jwt.decode(
        token, JWKS.get_signing_key_from_jwt(token).key, algorithms=["RS256"],
        issuer=ISSUER, audience="aitp-devflow",
        options={"require": ["exp", "iat", "sha", "run_id"]},
    )
    expected = dict(repository_id="1462445787", repository=REPO, ref=REF, event_name="push",
                    workflow_ref=f"{REPO}/.github/workflows/quality.yml@{REF}")
    if any(claims.get(k) != v for k, v in expected.items()) or not str(claims["run_id"]).isdigit():
        raise jwt.InvalidTokenError()
    return claims


@router.get("")
async def current_run(response: Response) -> DevFlowRun:
    response.headers["Cache-Control"] = "no-store"
    data = await redis.hgetall(KEY)
    if not data:
        return DevFlowRun(status="idle")
    if "report" in data:
        data["report"] = DevFlowReport.model_validate_json(data["report"])
    if data["status"] in ("queued", "running") and time.time() - int(data["created"]) > 1800:
        data["status"] = "timeout"
    return DevFlowRun.model_validate(data)


# A single public queue, bounded even if a visitor rotates addresses or devices.
START = """
local state = redis.call('HGET', KEYS[1], 'status')
local age = tonumber(ARGV[1]) - tonumber(redis.call('HGET',KEYS[1],'created') or '0')
if age < 1800 and (state == 'queued' or state == 'running') then return 0 end
if age < 180 then return 180-age end
if redis.call('EXISTS',KEYS[2]) == 0 then return -1 end
redis.call('DEL',KEYS[1])
redis.call('HSET',KEYS[1],'id',ARGV[2],'created',ARGV[1],'status','queued')
return 0
"""


@router.post("", status_code=202)
async def start(request: Request, response: Response) -> DevFlowRun:
    if request.headers.get("origin", settings.public_base_url) != settings.public_base_url or (
        request.headers.get("x-aitp-action") != "devflow"
    ):
        raise HTTPException(403, "Invalid action")
    delay = await redis.eval(START, 2, KEY, "devflow:online", int(time.time()), uuid4().hex)
    if delay < 0:
        raise HTTPException(503, "Dispatcher unavailable")
    if delay:
        raise HTTPException(429, "Please retry later", headers={"Retry-After": str(delay)})
    return await current_run(response)


FINISH = """
if redis.call('HGET',KEYS[1],'sha') ~= ARGV[1] then return 0 end
if redis.call('HGET',KEYS[1],'github_run') == ARGV[2] then return 1 end
if redis.call('HGET',KEYS[1],'status') ~= 'running' then return 0 end
redis.call('HSET',KEYS[1],'status',ARGV[3],'github_run',ARGV[2],'report',ARGV[4])
return 1
"""


@router.post("/report", status_code=204)
async def report(body: DevFlowReport, authorization: str = Header()) -> Response:
    if not authorization.startswith("Bearer ") or await redis.hget(KEY, "status") not in (
        "running", "passed", "failed"
    ):
        raise HTTPException(403, "No matching run")
    try:
        claims = await asyncio.to_thread(verify, authorization[7:])
    except jwt.PyJWTError:
        raise HTTPException(403, "Invalid GitHub identity")
    passed = (
        len(body.checks) == 3 and set(body.checks.values()) == {"success"}
        and {r.kind for r in body.rows} == {"api", "ui"}
        and all(r.status == "passed" for r in body.rows)
    )
    if not await redis.eval(FINISH, 1, KEY, claims["sha"], claims["run_id"],
                            "passed" if passed else "failed", body.model_dump_json()):
        raise HTTPException(409, "Unexpected commit or completed run")
    return Response(status_code=204)
