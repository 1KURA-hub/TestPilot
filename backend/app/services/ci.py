"""Parse external reports without executing Playwright code or trusting attachment paths."""

import base64
import hashlib
import json
import re
import stat
from io import BytesIO
from pathlib import Path, PurePosixPath
from typing import Literal
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from app.models import RunResult
from app.services.analysis import fingerprint
from app.services.report import redact
from fastapi import HTTPException
from pydantic import BaseModel, Field

ROOT = Path("/ci-artifacts")
MB = 1024**2


class Meta(BaseModel):
    repo: str = Field(min_length=1, max_length=200)
    branch: str = Field(min_length=1, max_length=256)
    commit_sha: str = Field(pattern="^[a-fA-F0-9]{7,64}$")
    environment: str = Field(default="default", max_length=128)
    pr_number: int | None = None
    external_run_id: str = Field(min_length=1, max_length=128)
    attempt: int = Field(default=1, ge=1)


class Trial(BaseModel):
    status: Literal["passed", "failed", "timedOut", "skipped", "interrupted"]
    duration: int = Field(ge=0, le=86400000)
    retry: int = Field(ge=0, le=100)
    error: dict | None = None
    attachments: list[dict] = []


class TestEntry(BaseModel):
    projectName: str = Field(default="", max_length=200)
    expectedStatus: Literal["passed", "failed", "skipped", "timedOut"] = "passed"
    results: list[Trial] = Field(min_length=1, max_length=20)


class Spec(BaseModel):
    id: str | None = None
    title: str = Field(max_length=1024)
    file: str = Field(max_length=1024)
    line: int
    tests: list[TestEntry]


class Group(BaseModel):
    title: str = Field(max_length=1024)
    specs: list[Spec] = []
    suites: list["Group"] = []


class Report(BaseModel):
    suites: list[Group]
    errors: list[dict] = []


class Network(BaseModel):
    statuses: list[int] = Field(max_length=100)
    slow: bool
    failed: bool
    target_present: bool


def evidence(trial):
    for a in trial.attachments:
        if a.get("name") == "aitp-network" and isinstance(a.get("body"), str):
            try:
                return Network.model_validate_json(base64.b64decode(a["body"], validate=True))
            except ValueError:
                return None


def message(trial):
    value = (trial.error or {}).get("message", "")
    return redact(re.sub(r"\x1b\[[0-9;]*m", "", str(value)))[:2048]


def classify(test):
    attempts = test.results
    last = attempts[-1]
    if any(t.status == "interrupted" for t in attempts):
        return "error", "unknown"
    if last.status == "skipped":
        if len(attempts) > 1 and any(t.status != "skipped" for t in attempts):
            return "error", "unknown"
        return "skipped", "skipped"
    if last.status == test.expectedStatus:
        return "passed", "flaky" if len(attempts) > 1 else "passed"
    if test.expectedStatus != "passed":
        return "failed", "unexpected"
    networks = [evidence(t) for t in attempts]
    statuses = {code for n in networks if n for code in n.statuses}
    errors = [message(t) for t in attempts]
    if 500 in statuses or any(
        re.search(
            r"Expected(?: string)?:.*|Received:|\b500 Internal Server Error", m, re.IGNORECASE
        )
        for m in errors
    ):
        return "failed", "code_bug"
    if (
        statuses & {502, 503, 504}
        or any(n and (n.failed or n.slow) for n in networks)
        or any(
            re.search(
                r"net::ERR_|ECONN|page.goto: Timeout|waiting for navigation|waitForLoadState", m
            )
            for m in errors
        )
    ):
        return "failed", "env_timeout"
    if (
        len(attempts) >= 3
        and [t.retry for t in attempts] == list(range(len(attempts)))
        and all(t.status in {"failed", "timedOut"} for t in attempts)
        and all(n and n.target_present and n.statuses for n in networks)
        and all(200 <= s < 400 for s in statuses)
        and all(
            re.search(r"locator\.(click|fill|check|waitFor|press|hover|selectOption):", m)
            and re.search(r"waiting for (locator|getBy)|strict mode violation", m)
            for m in errors
        )
    ):
        return "failed", "script_outdated"
    return "failed", "unknown"


def parse(meta, report, isolated):
    seen = set()

    def walk(groups, path):
        for group in groups:
            titles = path + [group.title]
            if len(titles) > 32 or sum(map(len, titles)) > 2048:
                raise HTTPException(422, "Test suite nesting or title too large")
            yield from walk(group.suites, titles)
            for spec in group.specs:
                for test in spec.tests:
                    parts = titles + [spec.title]
                    file = PurePosixPath(spec.file.replace(chr(92), "/"))
                    if file.is_absolute() or ".." in file.parts:
                        raise HTTPException(422, "Expected relative test file")
                    identity = [meta.repo, meta.environment, test.projectName, str(file), parts]
                    key = "ext:" + hashlib.sha256(json.dumps(identity).encode()).hexdigest()
                    if key in seen or len(seen) >= 2000:
                        raise HTTPException(422, "Duplicate test identity or too many tests")
                    seen.add(key)
                    status, category = classify(test)
                    quarantined = key in isolated
                    trials = test.results
                    info = {
                        "title": " > ".join(parts),
                        "title_path": parts,
                        "file": str(file),
                        "line": spec.line,
                        "project": test.projectName,
                        "expected": test.expectedStatus,
                        "attempts": [
                            {
                                "status": t.status,
                                "error": message(t),
                                "duration": t.duration,
                                "network": n.model_dump() if (n := evidence(t)) else None,
                                "attachments": [
                                    Path(str(a["path"])).name
                                    for a in t.attachments
                                    if a.get("path")
                                ],
                            }
                            for t in trials
                        ],
                    }
                    if spec.id:
                        info["instance"] = hashlib.sha256(
                            (spec.id + "@" + test.projectName).encode()
                        ).hexdigest()
                    row = RunResult(
                        test_key=key,
                        case_id=None,
                        case_version=None,
                        status=status,
                        duration_ms=sum(t.duration for t in trials),
                        retry_count=len(trials) - 1,
                        quarantined=quarantined,
                        error_message=message(trials[-1]) or None,
                        http_trace=[],
                        artifacts={},
                        external_meta=info,
                        error_type={
                            "code_bug": "assertion",
                            "env_timeout": "timeout",
                            "script_outdated": "locator_not_found",
                        }.get(category),
                        triage={
                            "category": category,
                            "repairable": category == "script_outdated"
                            and not quarantined
                            and not report.errors,
                        },
                    )
                    row.fingerprint = fingerprint(row)
                    yield row

    return list(walk(report.suites, []))


def unpack(raw, directory, *, allure=False):
    files = {}
    total = 0
    try:
        with ZipFile(BytesIO(raw)) as z:
            if len(z.infolist()) > 300:
                raise HTTPException(413, "Too many files")
            for item in z.infolist():
                path = PurePosixPath(item.filename)
                if (
                    not path.name
                    or path.is_absolute()
                    or ".." in path.parts
                    or chr(92) in item.filename
                    or ":" in item.filename
                    or stat.S_ISLNK(item.external_attr >> 16)
                    or item.flag_bits & 1
                ):
                    raise HTTPException(422, "Invalid attachment path")
                if item.is_dir():
                    continue
                if (
                    path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".md"}
                    and path.name != "trace.zip"
                ):
                    raise HTTPException(422, "Invalid attachment type")
                total += item.file_size
                if total > 60 * MB:
                    raise HTTPException(413, "Attachments too large")
                if allure and (item.file_size > 2048 or len(files) >= 64):
                    raise HTTPException(413, "Allure evidence too large")
                content = z.read(item)
                if allure:
                    from aitp_protocol.builds import scrub

                    if item.filename != hashlib.sha256(content).hexdigest() + ".md":
                        raise HTTPException(422, "Invalid Allure evidence")
                    if scrub(content.decode()) != content.decode():
                        raise HTTPException(422, "Unsanitized Allure evidence")
                name = uuid4().hex
                directory.mkdir(parents=True, exist_ok=True)
                (directory / name).write_bytes(content)
                files[name] = str(path)
    except (ValueError, BadZipFile, NotImplementedError):
        raise HTTPException(422, "Invalid archive")
    return files
