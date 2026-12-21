"""Extract bounded network and accessibility evidence from Playwright's own files."""

import base64
import json
import re
import zipfile
from pathlib import Path

from aitp_ci.cli import entries


def attach(trial, name, content):
    trial["attachments"].append(
        {"name": name, "body": base64.b64encode(content.encode()).decode()}
    )


def enrich(trial, root):
    files = {}
    for a in trial.get("attachments", []):
        if not a.get("path"):
            continue
        file = Path(a["path"]).resolve()
        if (
            file.is_relative_to(root)
            and file.is_file()
            and file.stat().st_size < 32_000_000
        ):
            files[a["name"]] = file
    if not {"trace", "error-context"} <= files.keys():
        return
    context = files["error-context"].read_text()
    block = re.search(r"# Page snapshot\s+```(?:yaml)?\s*(.*?)```", context, re.DOTALL)
    if not block:
        return
    aria = block[1]
    error = trial.get("error") or {}
    # Only count a concrete, uniquely visible semantic alternative to a failed action.
    message = error.get("message", "")
    role = (
        "button"
        if "locator.click:" in message
        else "textbox"
        if "locator.fill:" in message
        else None
    )
    targets = re.findall(r"(?m)^\s*- " + str(role) + r' "([^"]+)"', aria)
    present = len(targets) == 1 and bool(targets[0].strip())
    statuses = []
    slow = failed = False
    with zipfile.ZipFile(files["trace"]) as trace:
        for part in trace.infolist():
            if not part.filename.endswith(".network"):
                continue
            if part.file_size > 10_000_000:
                return
            for line in trace.read(part).splitlines():
                item = json.loads(line).get("snapshot", {})
                status = item.get("response", {}).get("status")
                if not status:
                    failed = True
                else:
                    statuses.append(status)
                slow |= item.get("time", 0) > 2000
    if not statuses:
        return
    net = {
        "statuses": sorted(set(statuses)),
        "slow": slow,
        "failed": failed,
        "target_present": present,
    }
    attach(trial, "aitp-network", json.dumps(net))
    attach(trial, "aitp-aria", aria[:6000])
    print("Failure evidence", net, (error.get("location") or {}).get("line"))


def extract(path, root):
    report = json.loads(path.read_text())
    for _, test in entries(report["suites"]):
        for trial in test["results"]:
            if trial["status"] in ("failed", "timedOut"):
                enrich(trial, root.resolve())
    path.write_text(json.dumps(report))
