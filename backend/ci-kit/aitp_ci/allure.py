"""Collect raw Allure files locally. Never inspect HTML or load report plugins."""

import io
import json
import re
import zipfile
from collections import defaultdict

from aitp_protocol.builds import AllureAttempt, AllureReport, Step, allure_name, scrub
from aitp_protocol.snapshot import digest


def read_file(path, limit):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise ValueError("Invalid or oversized report file")
    return path.read_bytes()


def collect(directory, started):
    results, fixtures, files = {}, defaultdict(list), {}
    budget = 32 * 1024**2
    for path in sorted(directory.iterdir()):
        if not path.name.endswith(("-result.json", "-container.json")):
            continue
        raw = read_file(path, min(budget, 2 * 1024**2))
        budget -= len(raw)
        item = json.loads(raw)
        if path.name.endswith("-container.json"):
            for child in item.get("children", []):
                if len(fixtures[child]) >= 100:
                    raise ValueError("Too many fixtures")
                fixtures[child].append(item)
        else:
            uid = item["uuid"]
            if not uid or uid in results or item["start"] < started:
                raise ValueError("Duplicate or stale Allure result")
            results[uid] = item
    if fixtures.keys() - results.keys():
        raise ValueError("Incomplete Allure run")

    def evidence(item, clean):
        names = []
        for a in item.get("attachments", []):
            source = a.get("source", "")
            if (
                a.get("type") != "text/plain"
                or a.get("name") in {"stdout", "stderr", "log"}
                or not re.fullmatch(r"[\w.-]{1,140}\.txt", source)
            ):
                continue
            p = directory / source
            if not p.is_file() or p.is_symlink() or p.stat().st_size > 16384:
                continue
            body = clean(read_file(p, 16384).decode("utf-8", "replace"))
            key = digest(body) + ".md"
            if len(files) < 64 or key in files:
                files[key] = body.encode()
                names.append(key)
            if len(names) >= 8:
                break
        return names

    def convert(result):
        params = result.get("parameters", [])
        if len(params) > 128:
            raise ValueError("Too many parameters")
        values = {str(p.get("value", "")) for p in params}
        values |= {v.strip("'\"") for v in values}

        def clean(s):
            s = scrub(s)
            for v in sorted(values, key=lambda value: (-len(value), value)):
                if v:
                    s = s.replace(v, "\x01")
            return s.replace("\x01", "[masked]")[:512]

        def step(raw, depth=0):
            status = raw.get("status") or "unknown"
            details = raw.get("statusDetails") or {}
            return {
                "name": clean(raw.get("name", "")),
                "status": status,
                "depth": depth,
                "duration": max(0, raw.get("stop", 0) - raw.get("start", 0)),
                "error": clean(details.get("message") or ""),
                "attachments": evidence(raw, clean) if status not in ("passed", "skipped") else [],
            }

        def steps(items, depth=0):
            for raw in items:
                # allure-pytest may emit a registration placeholder for a finalizer.
                if (
                    not raw.get("status")
                    and "stop" not in raw
                    and not raw.get("statusDetails")
                    and raw.get("name", "").endswith("::<lambda>")
                ):
                    continue
                yield Step(**step(raw, depth))
                yield from steps(raw.get("steps", []), depth + 1)

        def hooks(phase):
            return list(
                steps(
                    hook
                    for container in fixtures[result["uuid"]]
                    for hook in container.get(phase, [])
                )
            )

        full = result.get("fullName") or result["name"]
        identity = result.get("historyId") or sorted(
            (p["name"], str(p.get("value", ""))) for p in params if not p.get("excluded")
        )
        return AllureAttempt(
            **step(result),
            start=result["start"],
            identity=digest(json.dumps([full, identity])),
            full_name=clean(full) if not result.get("fullName") else allure_name(full),
            parameters=[scrub(p["name"])[:80] for p in params[:32] if p.get("mode") != "hidden"],
            steps=list(steps(result.get("steps", []))),
            befores=hooks("befores"),
            afters=hooks("afters"),
        )

    attempts = []
    budget = 5 * 1024**2
    for result in sorted(results.values(), key=lambda r: (r["start"], r.get("stop", 0), r["uuid"])):
        item = convert(result)
        budget -= len(item.model_dump_json().encode()) + 1
        if budget < 0:
            raise ValueError("Report too large")
        attempts.append(item)
    report = AllureReport(attempts=attempts)
    if not files:
        return report, None
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, content in sorted(files.items()):
            archive.writestr(zipfile.ZipInfo(name), content)
    return report, stream.getvalue()
