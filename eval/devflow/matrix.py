"""Protected Actions benchmark. Worktree mutations never reach the default branch."""

import asyncio
import base64
import json
import os
import re
import subprocess
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from types import SimpleNamespace as NS

from aitp_ci.cli import entries
from aitp_ci.indexer import Index
from aitp_ci.inspection import scan
from aitp_ci.regression import selectors
from aitp_ci.sync import changes, collected
from aitp_ci.verify import ast
from aitp_protocol import ScopedOp
from aitp_protocol.snapshot import digest
from evidence import action_failure, enrich, match_failed_button
from impact import select_tests
from scenarios import CASES, variants
from triage import TestEntry, classify

tmp = Path(os.environ["RUNNER_TEMP"])
out = tmp / "summary.json"
flow = os.environ["FLOW"]
case = CASES[flow]
web = Path(f"web/src/{case.page}.jsx")
helper = Path(f"tests/e2e/src/{case.helper}.ts")
work = Path("tests/e2e")
tools = tmp / "tools"
base = os.environ["GITHUB_SHA"]
playwright = ["node_modules/.bin/playwright", "test", "--reporter=json"]


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def save(data):
    out.write_text(json.dumps(data, ensure_ascii=False, indent=2))


def test(key, args, retries=0):
    assert not os.getenv("AITP_LLM_API_KEY")
    report = tmp / (key + ".json")
    proc = subprocess.run(
        [
            *playwright,
            "--config=matrix.config.ts",
            "--workers=1",
            "--forbid-only",
            f"--retries={retries}",
            *args,
        ],
        cwd=work,
        timeout=240,
        env=dict(os.environ, PLAYWRIGHT_JSON_OUTPUT_FILE=str(report)),
        check=False,
    )
    data = json.loads(report.read_text())
    assert not data["errors"], str(data["errors"])[:300]
    rows = []
    for spec, t in entries(data["suites"]):
        assert t["expectedStatus"] == "passed" and len(t["results"]) >= 1
        row = {
            "title": spec["title"],
            "file": spec["file"],
            "line": spec["line"],
            "statuses": [r["status"] for r in t["results"]],
            "ms": sum(r["duration"] for r in t["results"]),
        }
        rows.append(row)
    assert rows and proc.returncode == int(
        any(r["statuses"][-1] != "passed" for r in rows)
    ), key
    print(
        key,
        len(rows),
        [(r["title"], r["statuses"]) for r in rows if r["statuses"] != ["passed"]],
        flush=True,
    )
    return rows, data


def attachment(t, name):
    a = next((a for a in t["attachments"] if a["name"] == name), None)
    if a is None:
        raise ValueError(
            f"Missing {name}, received {[x['name'] for x in t['attachments']]}"
        )
    return base64.b64decode(a["body"]) if "body" in a else Path(a["path"]).read_bytes()


def observe(key, report):
    errors = []
    for spec, t in entries(report["suites"]):
        if t["results"][-1]["status"] == "passed":
            continue
        visible = []
        paired = 0
        for trial in t["results"]:
            action = action_failure(trial, helper)
            if action != trial.get("error"):
                paired += 1
                trial["error"] = action
            enrich(trial, (work / "test-results").resolve())
            items = []
            if (
                str(
                    (trial.get("error") or {}).get("location", {}).get("file", "")
                ).endswith(str(helper))
                and "locator.click:" in trial["error"]["message"]
            ):
                items = json.loads(attachment(trial, "aitp-visible"))
            # Only visible enabled buttons carrying a real accessible label.
            visible = [
                b for b in items if b["name"] and b["text"] and b["name"] != b["text"]
            ]
            for a in trial["attachments"]:
                if a["name"] == "aitp-network":
                    net = json.loads(base64.b64decode(a["body"]))
                    # Compare visible button text to the failed action, independently of the mutation.
                    msg = trial["error"]["message"]
                    hits = [
                        b
                        for b in visible
                        if match_failed_button(msg, b["text"])
                        and sum(v["name"] == b["name"] for v in visible) == 1
                    ]
                    net["target_present"] = len(hits) == 1
                    a["body"] = base64.b64encode(json.dumps(net).encode()).decode()
                    print(key, "network", net, flush=True)
        _, category = classify(TestEntry.model_validate(t))
        loc = t["results"][-1]["error"].get("location", {})
        row = {
            "title": spec["title"],
            "category": category,
            "paired_waiters": paired,
            "line": loc.get("line"),
            "file": spec["file"],
            "test_line": spec["line"],
        }
        same_frame = all(
            r["error"].get("location", {}).get("line") == loc.get("line")
            and r["error"].get("location", {}).get("file", "").endswith(str(helper))
            for r in t["results"]
        )
        if (
            same_frame
            and category == "script_outdated"
            and str(loc.get("file", "")).endswith(str(helper))
        ):
            # Never pass scripts, arbitrary attributes or pages to the model job.
            clean = [
                b
                for b in visible
                if re.fullmatch(r"[一-鿿]{2,12}", b["name"])
                and re.fullmatch(r"[一-鿿]{2,12}", b["text"])
            ]
            (tmp / (key + ".buttons")).write_text(json.dumps(clean))
            row["eligible"] = True
        errors.append(row)
    return errors


def build(cfg):
    idx = Index(Path.cwd(), cfg)
    items = idx.build()
    collected(cfg, items, tmp / "collection")
    return {
        i.key: dict(i.model_dump(), test_id=digest(f"1:{i.key}")) for i in items
    }, sorted(idx.issues)


def measure():
    assert git("rev-parse", "HEAD") == base
    cfg = next(
        c for c in scan(Path.cwd(), ["tests/e2e"]).roots if c.root == "tests/e2e"
    )
    with (tmp / "collection").open("w") as f:
        subprocess.run([*playwright, "--list"], cwd=work, stdout=f, check=True)
    old, _ = build(cfg)
    original = web.read_text()
    summary = {
        "flow": flow,
        "sha": base,
        "run": os.environ["GITHUB_RUN_ID"],
        "runner_digest": digest(
            "".join(
                Path(__file__).with_name(n).read_text()
                for n in [
                    "matrix.py",
                    "evidence.py",
                    "capture.ts",
                    "scenarios.py",
                    "triage.py",
                    "impact.py",
                ]
            )
        ),
        "attempt": os.environ["GITHUB_RUN_ATTEMPT"],
        "source": str(web),
        "helper": str(helper),
        "action": case.action,
        "variants": {},
    }
    for key, (a, b) in variants(case):
        assert original.count(a) == 1
        web.write_text(original.replace(a, b))
        git("add", "--", str(web))
        target = git(
            "commit-tree", git("write-tree"), "-p", base, "-m", flow + " " + key
        )
        git("restore", "--staged", "--worktree", "--", str(web))
        diff = changes(Path.cwd(), base, target)
        assert diff.paths == [str(web)]
        graph, issues = build(cfg)
        # Explicit business references for the entire PO, never individual test IDs.
        notes = [
            NS(id=1, sid="1-" + k, content="git:" + str(web))
            for k, x in graph.items()
            if x["path"] == str(helper)
        ]
        snap = NS(
            id=1,
            root=cfg.root,
            framework=cfg.framework,
            commit_sha=target,
            changes=diff.model_dump(),
            issues=issues,
        )
        plan = select_tests(snap, graph, old, notes, base, [], False)
        summary["variants"][key] = {
            "target": target,
            "paths": diff.paths,
            "full": plan.full,
            "reasons": plan.reasons,
            "selected": [{"name": t.name, "reasons": t.reasons} for t in plan.tests],
            "args": selectors(plan.model_dump(), cfg.root),
        }
    (work / "matrix.config.ts").write_text(
        'import config from "./playwright.config";\nconfig.use.actionTimeout=4000; export default config;\n'
    )
    # Register in the owning suite. Shared fixture imports are cached across specs.
    fixture = work / "tests" / f"{case.suite}.spec.ts"
    fixture.write_text(
        fixture.read_text() + "\n" + Path(__file__).with_name("capture.ts").read_text()
    )
    summary["baseline"] = test("baseline", [])[0]
    assert all(r["statuses"] == ["passed"] for r in summary["baseline"])
    save(summary)
    for key, (a, b) in sorted(
        variants(case), key=lambda pair: not pair[0].startswith("drift")
    ):
        row = summary["variants"][key]
        git("restore", "--source", row["target"], "--", str(web))
        assert web.read_text() == original.replace(a, b)
        if key in ("state", "disabled"):
            row["control"] = test(key + "-full", [])[0]
        row["execution"], report = test(key, row["args"], 2)
        assert len(row["execution"]) == len(row["selected"])
        row["errors"] = observe(key, report)
        save(summary)
    git("restore", "--", str(web), str(fixture))


async def suggest(key, error):
    from aitp_ci.agent import explore
    from aitp_ci.llm_gateway import Gateway

    items = json.loads((tmp / (key + ".buttons")).read_text())
    line = error["line"]
    source = helper.read_text()
    ref = ast(source, str(helper), "", line, owner=case.action, cwd=tools)
    ctx = {
        "locator": ref["old"],
        "title": error["title"],
        "error": "locator.click: Timeout",
        "aria": ["button " + b["name"] for b in items] if key != "drift2" else [],
        "constraint": "Only replace the button name inside its existing scope. Use button strategy and null within. Abandon if evidence is missing.",
    }
    for layer in ["L1", "L2"]:
        gw = Gateway()
        evidence = {"layer": layer}
        try:
            if layer == "L1":
                choice = await gw.choose(ctx)
                scene = json.dumps(ctx["aria"], ensure_ascii=False)
            else:
                folder = tmp / ("preview-" + key)
                folder.mkdir()
                # Serve only captured button nodes. No scripts, user data, or network.

                nodes = []
                for b in items:
                    node = b["html"]
                    assert re.fullmatch(
                        r'<button aria-label="[一-鿿]+">[一-鿿\s]*</button>', node
                    )
                    nodes.append(node)
                (folder / "index.html").write_text(
                    '<meta charset="utf-8">' + "".join(nodes)
                )
                with ThreadingHTTPServer(
                    ("127.0.0.1", 0),
                    partial(SimpleHTTPRequestHandler, directory=str(folder)),
                ) as server:
                    os.environ["AITP_TARGET_BASE"] = (
                        f"http://127.0.0.1:{server.server_port}"
                    )
                    Thread(target=server.serve_forever, daemon=True).start()
                    try:
                        choice = await explore(
                            gw, ctx, os.environ["AITP_TARGET_BASE"] + "/index.html"
                        )
                    finally:
                        server.shutdown()
                scene = ctx["preview"]
            if (
                choice.action != "replace_locator"
                or choice.strategy != "button"
                or choice.within
                or scene.count(choice.value) != 1
                or sum(b["name"] == choice.value for b in items) != 1
            ):
                raise ValueError("insufficient evidence")
            op = ScopedOp(
                op=choice.action,
                file=str(helper),
                symbol="1-" + digest(str(helper) + case.action),
                line=line,
                fingerprint=ref["fingerprint"],
                value=choice.value,
                strategy=choice.strategy,
                within=None,
            )
            updated = ast(
                source, str(helper), "", line, op, owner=case.action, cwd=tools
            )["updated"]
            evidence.update(
                op=op.model_dump(),
                before=source.splitlines()[line - 1].strip(),
                after=updated.splitlines()[line - 1].strip(),
                sha256=digest(updated),
            )
        except Exception as exc:  # noqa: BLE001 - report model and browser failures per attempt
            evidence["failure"] = type(exc).__name__
        evidence.update(usage=gw.usage(), trace=gw.trace)
        yield evidence
        if "op" in evidence:
            break


async def propose():
    summary = json.loads(out.read_text())
    for key, row in summary["variants"].items():
        row["attempts"] = []
        if len(row["errors"]) == 1 and row["errors"][0].get("eligible"):
            async for item in suggest(key, row["errors"][0]):
                row["attempts"].append(item)
                print(
                    key,
                    item["layer"],
                    item.get("failure", "proposed"),
                    item["trace"],
                    flush=True,
                )
                save(summary)
    save(summary)


def verify():
    summary = json.loads(out.read_text())
    original = helper.read_text()
    for key, row in summary["variants"].items():
        if not row["attempts"] or "op" not in row["attempts"][-1]:
            continue
        item = row["attempts"][-1]
        op = ScopedOp.model_validate(item["op"])
        updated = ast(
            original, str(helper), "", op.line, op, owner=case.action, cwd=tools
        )["updated"]
        assert digest(updated) == item["sha256"]
        error = row["errors"][0]
        args = [re.escape(error["file"]) + ":" + str(error["test_line"])]
        git("restore", "--source", row["target"], "--", str(web))
        helper.write_text(updated)
        try:
            row["repeat"] = [test(f"{key}-repeat{i}", args)[0] for i in range(3)]
            row["file"] = test(key + "-related", [re.escape(error["file"]) + "$"])[0]
            assert helper.read_text() == updated
            save(summary)
        finally:
            git("restore", "--", str(web), str(helper))
    assert not git("status", "--porcelain", "--untracked-files=no")


def cleanup():
    ids = [os.environ["MYSQL_CONTAINER"], os.environ["REDIS_CONTAINER"]]
    assert all(re.fullmatch("[0-9a-f]{64}", x) for x in ids)
    subprocess.run(["docker", "stop", *ids], check=True)
    states = subprocess.check_output(
        ["docker", "inspect", "--format", "{{.State.Running}}", *ids], text=True
    )
    assert states.split() == ["false", "false"]
    summary = json.loads(out.read_text())
    summary["cleanup"] = digest(states + "".join(ids))
    save(summary)


if __name__ == "__main__":
    if sys.argv[1] == "propose":
        asyncio.run(propose())
    else:
        {"measure": measure, "verify": verify, "cleanup": cleanup}[sys.argv[1]]()
