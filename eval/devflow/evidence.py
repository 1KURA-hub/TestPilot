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


def limit_snapshot(path):
    report = json.loads(path.read_text())
    for _, test in entries(report["suites"]):
        for trial in test["results"]:
            for attachment in trial.get("attachments", []):
                if attachment["name"] == "aitp-aria":
                    body = base64.b64decode(attachment["body"]).decode()
                    prefix = body.partition('- button "')[0]
                    if not prefix.strip() or prefix == body:
                        raise ValueError("Expected login page with button")
                    attachment["body"] = base64.b64encode(prefix.encode()).decode()
    path.write_text(json.dumps(report))


def match_failed_button(msg: str, text: str) -> bool:
    """Match a visible button's text strictly against the last failed getByRole('button', { name: ... })."""
    wait_line = re.search(r"waiting for ([^\n]+)", msg)
    if not wait_line:
        return False
    clauses = re.findall(
        r"getByRole\(\s*['\"]button['\"]\s*,\s*\{\s*name:\s*([^,}]+)",
        wait_line.group(1),
    )
    if not clauses:
        return False
    spec = clauses[-1].strip()
    if len(spec) >= 2 and spec[0] == spec[-1] and spec[0] in ("'", '"'):
        return text == spec[1:-1]
    m = re.fullmatch(r"/(.+)/([a-z]*)", spec)
    if m:
        flags = re.IGNORECASE if "i" in m.group(2) else 0
        return bool(re.search(m.group(1), text, flags))
    return False


def action_failure(trial, helper):
    """Pair a concurrent response waiter with its one exact click frame."""
    main = trial.get("error") or {}
    raw_errors = trial.get("errors", [])
    messages = [
        re.sub(r"\x1b\[[0-9;]*m", "", r.get("message", ""))
        for r in raw_errors
    ]
    texts = [
        re.sub(
            r"\x1b\[[0-9;]*m",
            "",
            (r.get("message", "") + "\n" + r.get("stack", "")),
        )
        for r in raw_errors
    ]
    if "page.waitForResponse:" not in main.get("message", "") or len(messages) != 2:
        return main
    click_idxs = [
        i
        for i, s in enumerate(messages)
        if ("locator.click: Timeout" in s or "locator.click: Test ended." in s)
        and "waiting for getByRole" in s
    ]
    if len(click_idxs) != 1:
        return main
    click_idx = click_idxs[0]
    click_msg = messages[click_idx]
    if not all(
        "page.waitForResponse:" in s or i == click_idx
        for i, s in enumerate(messages)
    ):
        return main
    frames = [
        int(n)
        for n in re.findall(re.escape(str(helper)) + r":(\d+):\d+", texts[click_idx])
    ]
    if not frames:
        return main
    return {
        "location": {"file": str(helper), "line": frames[0]},
        "message": click_msg,
    }
