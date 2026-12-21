import asyncio
import json
import re
from hashlib import sha1
from time import monotonic
from urllib.parse import urlsplit

try:
    from asyncio import timeout as deadline
except ImportError:  # Python 3.10 in Jammy
    from async_timeout import timeout as deadline

import httpx
from pydantic import ValidationError

from app.core.config import settings
from app.engine.assertions import PathMissing, SpecMissing, check_assertion, jsonpath
from app.engine.events import emit
from app.engine.variables import MissingVariable, TOKEN, Variables
from app.models import RunResult
from app.services import heal
from app.services.cases import references
from app.schemas.dsl import HttpStep, JsonPathAssertion


class BlockedTarget(ValueError):
    pass


def resolve_url(project, path):
    base = project.settings["internal_target_base"]
    expected = settings.internal_target_base.rstrip("/") + "/s/" + project.sandbox_id
    if (base != expected and not getattr(project, "external", False)) or urlsplit(
        base
    ).hostname not in project.settings.get("allowed_hosts", ["target"]):
        raise BlockedTarget("Target host not allowed by project allowlist")
    if not isinstance(path, str) or not re.fullmatch(r"/api/[a-zA-Z0-9_./-]+", path) or ".." in path:
        raise BlockedTarget("Target not allowed: expected a sandbox-relative /api/ path")
    return base + path


def parse_step(step):
    request = step["request"]
    path = request["path"].removeprefix("{{env.target_base}}")
    if not path.startswith("/api/"):
        raise BlockedTarget("Target not allowed: expected a sandbox-relative /api/ path")
    return HttpStep.model_validate({**step, "request": {**request, "path": path}})


def redact(value):
    if isinstance(value, dict):
        return {
            k: (
                "[redacted]"
                if k.lower() in {"password", "token", "authorization", "cookie", "set-cookie"}
                else redact(v)
            )
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact(v) for v in value]
    return value


def response_trace(response):
    body = response.text
    stack = None
    try:
        decoded = response.json()
    except ValueError:
        if "Traceback (most recent call last)" in body:
            stack = body
    else:
        if isinstance(decoded, dict):
            stack = decoded.get("stack") or decoded.get("traceback")
        body = json.dumps(redact(decoded), ensure_ascii=False, separators=(",", ":"))
    encoded = body.encode("utf-8", errors="replace")
    return {
        "status": response.status_code,
        "headers": redact(dict(response.headers)),
        "body": encoded[:8192].decode("utf-8", errors="ignore"),
        "truncated": len(encoded) > 8192,
    }, stack


def classify(exc, response):
    if isinstance(exc, (httpx.TimeoutException, asyncio.TimeoutError)):
        return "timeout"
    if isinstance(exc, (BlockedTarget, httpx.HTTPError, httpx.InvalidURL)):
        return "conn_error"
    if response is not None and response.status_code >= 500:
        return "http_5xx"
    if isinstance(exc, PathMissing):
        return "path_not_found"
    if isinstance(exc, MissingVariable):
        return "upstream_failed"
    if isinstance(exc, SpecMissing):
        return "schema_not_found"
    return "assertion"


async def execute_case(client, project, run_id, case, row=None, spec=None, records=None, fields=()):
    start = monotonic()
    row = row or {}
    result = RunResult(
        run_id=run_id,
        case_id=case.id,
        case_version=case.version,
        data_row=row.get("name"),
        status="passed",
        http_trace=[],
        artifacts={},
    )
    variables = Variables(
        row,
        {**getattr(project, "variables", {}), "target_base": project.settings["internal_target_base"]},
    )
    unavailable = set()
    for index, raw in enumerate(case.steps, 1):
        trace = {"step": index, "req": {}, "resp": None, "elapsed_ms": 0}
        log = dict(case_id=case.id, step=index, data_row=result.data_row)
        if result.status == "failed":
            refs = {s.partition("|")[0].strip() for s in TOKEN.findall(json.dumps(raw)) if "|" not in s}
            unavailable.update(item["var"] for item in raw.get("extract", []))
            if refs & unavailable:
                trace["error_type"] = "upstream_failed"
                trace["req"] = redact(raw["request"])
                result.http_trace.append(trace)
                await emit(
                    run_id,
                    "step_log",
                    "upstream_failed: missing extracted variable",
                    level="error",
                    **log,
                )
            continue
        result.http_trace.append(trace)
        response = None
        before = monotonic()
        try:
            step = parse_step(raw)
            req = step.request
            url = resolve_url(project, variables.render(req.path))
            headers = {k: str(variables.render(v)) for k, v in req.headers.items()}
            if any(k.lower() == "host" for k in headers):
                raise BlockedTarget("Host override forbidden")
            body = variables.render(req.json_body)
            trace["req"] = redact(dict(method=req.method, url=url, headers=headers, body=body))
            timeout = min(
                project.settings.get("step_timeout_ms", 10000) / 1000, 60 - (monotonic() - start)
            )
            async with deadline(timeout):
                if getattr(project, "external", False):
                    from app.core.environments import pinned

                    response = await pinned(client, req.method, url, headers=headers, json=body)
                else:
                    response = await client.request(
                        req.method, url, headers=headers, json=body, follow_redirects=False
                    )
            elapsed = trace["elapsed_ms"] = round((monotonic() - before) * 1000)
            trace["resp"], stack = response_trace(response)
            for position, check in enumerate(step.assertions):
                try:
                    check_assertion(check, response, elapsed, variables, spec)
                except PathMissing:
                    if (
                        records is None
                        or not isinstance(check, JsonPathAssertion)
                        or not response.is_success
                    ):
                        raise
                    old = await heal.previous_body(result, index, trace["req"])
                    record = heal.drift(
                        old,
                        response.json(),
                        check.expr,
                        index,
                        position,
                        fields,
                        references([raw])[0][0],
                    )
                    if not record:
                        raise
                    records.append(record)
                    await emit(run_id, "heal_attempt", check.expr, heal_type="field_drift", **log)
                    updated = check.model_copy(update={"expr": record.after["expr"]})
                    check_assertion(updated, response, elapsed, variables, spec)
                    if record.verify_status == "failed":
                        raise ValueError(record.reasoning)
            for extraction in step.extract:
                if extraction.source == "header":
                    value = response.headers.get(extraction.expr)
                    if value is None:
                        raise PathMissing(f"Missing header: {extraction.expr}")
                else:
                    value = jsonpath(response.json(), extraction.expr)
                variables.extracted[extraction.var] = value
            await emit(
                run_id,
                "step_log",
                f"{req.method} {req.path} -> {response.status_code} ({elapsed}ms)",
                **log,
            )
        except (
            ValueError,
            KeyError,
            TypeError,
            httpx.HTTPError,
            httpx.InvalidURL,
            asyncio.TimeoutError,
        ) as exc:
            result.status = "failed"
            result.failed_step = index
            result.error_type = trace["error_type"] = classify(exc, response)
            if response is None:
                trace["elapsed_ms"] = round((monotonic() - before) * 1000)
            else:
                result.stack = str(stack)[:8192] if stack else None
            msg = "Invalid HTTP step" if isinstance(exc, ValidationError) else str(exc)
            result.error_message = (msg or result.error_type)[:500]
            if getattr(project, "sensitive", False):
                result.error_message = result.error_type
                result.stack = None
            signature = f"{result.error_type}:{raw['request']['path']}:{result.error_message}"
            result.fingerprint = sha1(signature.encode()).hexdigest()[:16]
            unavailable.update(item["var"] for item in raw.get("extract", []))
            await emit(run_id, "step_log", result.error_message, level="error", **log)
    result.duration_ms = round((monotonic() - start) * 1000)
    if getattr(project, "sensitive", False):
        for t in result.http_trace:
            t["req"] = {}
            t["resp"] = None
    await heal.finish(result, records)
    return result
