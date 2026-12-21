"""Grouped repair has three trust domains: proposal, isolated runs, evidence review."""

import json
import os
import re
import subprocess
from collections import Counter
from hashlib import sha256
from pathlib import Path

from aitp_protocol import ScopedOp
from aitp_protocol.snapshot import digest

from .cli import api, entries
from .inspection import Checkout
from .repair import candidate, failure_data, git, post_status
from .verify import ast, safe_env


def resolve(scope, location):
    file = location["file"].replace("\\", "/")
    matches = [
        x
        for x in scope.get("actions", [])
        if (file == x["path"] or file.endswith("/" + x["path"]))
        and location["line"] == x["line"]
    ]
    if len(matches) != 1:
        raise ValueError(scope.get("blocked", "ambiguous or missing action frame"))
    return matches[0]


async def prepare(args, context):
    if (
        not args.no_pr
        or not args.output
        or os.environ.get("GITHUB_REPOSITORY") != context["repo"]
        or os.environ.get("GITHUB_EVENT_NAME") not in ("push", "workflow_dispatch")
        or os.environ.get("GITHUB_REF") != "refs/heads/" + context["branch"]
        or git("rev-parse", "HEAD") != context["commit_sha"]
        or git("status", "--porcelain", "--untracked-files=no")
    ):
        raise ValueError("Requires protected clean checkout and private output")
    if not os.getenv("AITP_LLM_API_KEY") or not os.getenv("AITP_NODE_MODULES"):
        raise ValueError("Missing model or trusted TypeScript installation")
    report = json.loads(Path("aitp-report.json").read_text())
    for failure in context["failures"][:5]:
        prior = failure["previous"]
        if prior and (
            args.max_layer != "L2"
            or len(prior) != 1
            or prior[0]["status"] not in ("abandoned", "verify_failed")
        ):
            continue
        layer = "L2" if prior else "L1"
        parent = prior[0]["id"] if prior else None
        try:
            scope = failure["scope"]
            loc, trial = failure_data(failure, report, True)
            action = resolve(scope, loc)
            if report.get("errors") or not set(action["instances"]) <= {
                digest(s["id"] + "@" + t["projectName"])
                for s, t in entries(report["suites"])
            }:
                raise ValueError("Incomplete original report")
            source = Checkout(Path.cwd()).read(Path(action["path"]))
            trials = next(
                test["results"]
                for spec, test in entries(report["suites"])
                if digest(spec["id"] + "@" + test["projectName"]) == failure["instance"]
            )
            if (
                len(trials) != len(failure["attempts"])
                or trials[-1] is not trial
                or any(
                    resolve(scope, t["error"]["location"]) != action
                    or t["status"] != a["status"]
                    for t, a in zip(trials, failure["attempts"])
                )
            ):
                raise ValueError("Inconsistent retry frames")
        except (ValueError, KeyError, OSError, StopIteration):
            api(
                "POST",
                "repair/attempts",
                json={
                    "build_id": args.build_id,
                    "result_id": failure["result_id"],
                    "layer": layer,
                    "parent_id": parent,
                    "ops": [],
                    "reason": scope.get(
                        "blocked", "ambiguous frame or missing evidence"
                    ),
                    "usage": {
                        "prompt_tokens": 0,
                        "completion_tokens": 0,
                        "tool_steps": 0,
                        "duration_ms": 0,
                    },
                },
            )
            continue
        item, op, updated, *_ = await candidate(
            layer,
            args.build_id,
            failure,
            trial,
            source,
            loc["line"],
            "",
            parent,
            prior[0]["ops"] if prior else None,
            action,
        )
        if not op:
            continue
        args.output.mkdir(mode=0o700, exist_ok=False)
        (args.output / "candidate.ts").write_bytes(updated.encode())
        (args.output / "manifest.json").write_text(
            json.dumps(
                {
                    "item": item,
                    "baseline": context["commit_sha"],
                    "op": op.model_dump(),
                    "action": action,
                    "workdir": scope["workdir"],
                    "target": failure["instance"],
                    "project": failure["project"],
                    "title": failure["title_path"][-1],
                    "file": scope["test_path"],
                    "candidate_sha256": sha256(updated.encode()).hexdigest(),
                }
            )
        )
        return 0
    return 1


def instances(report):
    if report.get("errors"):
        raise ValueError("Runner errors")
    ids = []
    for spec, test in entries(report["suites"]):
        if (
            test["expectedStatus"] != "passed"
            or len(test["results"]) != 1
            or test["results"][0]["status"] != "passed"
            or test["results"][0]["retry"] != 0
        ):
            raise ValueError("Failed, skipped or retried")
        ids.append(digest(spec["id"] + "@" + test["projectName"]))
    return Counter(ids)


def review(folder):
    def read(name):
        return json.loads((folder / name).read_bytes())

    m = read("manifest.json")
    sha = sha256((folder / "candidate.ts").read_bytes()).hexdigest()
    if sha != m["candidate_sha256"]:
        raise ValueError("Changed candidate")
    for i in range(3):
        if instances(read(f"target-{i}.json")) != Counter([m["target"]]):
            raise ValueError("Expected exactly one target")
    covered = instances(read("regression.json"))
    if covered != Counter(m["action"]["instances"]):
        raise ValueError("Missing or unexpected caller")
    cleanup = read("cleanup.json")
    if (
        cleanup["candidate_sha256"] != sha
        or cleanup["baseline"] != m["baseline"]
        or cleanup["item"] != m["item"]
        or cleanup["result"] != "verified"
        or cleanup["residue"] != "none"
        or read("exit-codes.json") != [0, 0, 0, 0]
    ):
        raise ValueError("Unverified cleanup or failed process")
    return {
        "passed": 3,
        "invariant": True,
        "file_passed": True,
        "clean": True,
        "covered": sorted(covered),
        "candidate_sha256": sha,
        "cleanup_sha256": sha256((folder / "cleanup.json").read_bytes()).hexdigest(),
    }


def submit(args):
    item = json.loads((args.folder / "manifest.json").read_text())["item"]
    try:
        evidence = review(args.folder)
    except (ValueError, KeyError, OSError):
        post_status(item, "verify_failed")
        raise
    post_status(item, "verified", verify=evidence)
    return 0


def execute(args):
    """Only in an isolated disposable checkout. A separate job checks cleanup."""
    if any(
        os.getenv(k)
        for k in ("AITP_TOKEN", "AITP_LLM_API_KEY", "GITHUB_TOKEN", "GH_TOKEN")
    ):
        raise ValueError("Validation requires a credential-free job")
    folder = args.folder.resolve()
    m = json.loads((folder / "manifest.json").read_text())
    if git("rev-parse", "HEAD") != m["baseline"] or git(
        "status", "--porcelain", "--untracked-files=no"
    ):
        raise ValueError("Different baseline")
    checkout = Checkout(Path.cwd())
    op = ScopedOp.model_validate(m["op"])
    work = checkout.path(m["workdir"])
    target = checkout.path(op.file)
    candidate_bytes = (folder / "candidate.ts").read_bytes()
    expected = ast(
        checkout.read(Path(op.file)),
        op.file,
        m["title"],
        op.line,
        op,
        owner=m["action"]["method"],
        cwd=work,
    )["updated"].encode()
    if (
        expected != candidate_bytes
        or sha256(expected).hexdigest() != m["candidate_sha256"]
    ):
        raise ValueError("Unapproved edit")
    paths = [
        re.escape(str(checkout.path(p).relative_to(work))) + "$"
        for p in m["action"]["files"]
    ]
    single = [
        re.escape(str(checkout.path(m["file"]).relative_to(work))) + "$",
        "--grep",
        re.escape(m["title"]) + "$",
    ]
    if m["project"]:
        single += ["--project", m["project"]]
    codes = []
    original = target.read_bytes()
    target.write_bytes(expected)
    try:
        for i in range(4):
            file = folder / (f"target-{i}.json" if i < 3 else "regression.json")
            if file.exists() or file.is_symlink() or target.read_bytes() != expected:
                raise ValueError("Unexpected artifact or candidate change")
            proc = subprocess.run(
                [
                    str(work / "node_modules/.bin/playwright"),
                    "test",
                    *(
                        ["--config=aitp-drill.config.ts"]
                        if getattr(args, "login_drill", False)
                        else []
                    ),
                    "--retries=0",
                    "--forbid-only",
                    "--workers=1",
                    "--reporter=json",
                    *(single if i < 3 else paths),
                ],
                env={**safe_env(), "PLAYWRIGHT_JSON_OUTPUT_FILE": str(file)},
                cwd=work,
                check=False,
                timeout=180,
            )
            codes.append(proc.returncode)
            if (
                target.read_bytes() != expected
                or git("diff", "--name-only", "HEAD") != op.file
            ):
                raise ValueError("Sources changed during execution")
        (folder / "exit-codes.json").write_text(json.dumps(codes))
        return int(any(codes))
    finally:
        if target.resolve() == target and target.is_file():
            target.write_bytes(original)
