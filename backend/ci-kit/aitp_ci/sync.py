import json
import os
import subprocess
from pathlib import Path

from aitp_protocol.snapshot import CleanupCheck, Upload, digest

from .indexer import Index
from .inspection import github_payload, scan


def collected(config, symbols, file):
    """Map a separately collected manifest. Persist hashes, never raw parameters."""
    tests = [s for s in symbols if s.kind == "test"]
    pairs = []
    if config.framework == "pytest":
        for line in file.read_text().splitlines():
            if "::" not in line:
                continue
            path, *parts = line.split("[", 1)[0].split("::")
            name = ".".join(parts)
            pairs.append(
                (
                    [
                        s
                        for s in tests
                        if s.path == str(Path(config.workdir) / path) and s.name == name
                    ],
                    line,
                )
            )
    else:
        from .cli import entries

        report = json.loads(file.read_text())
        if report.get("errors"):
            raise ValueError("Collection errors")
        for spec, trial in entries(report["suites"]):
            matches = [
                s
                for s in tests
                if s.line == spec["line"]
                and any(s.path == str(Path(p) / spec["file"]) for p in config.case_paths)
            ]
            pairs.append((matches, spec["id"] + "@" + trial["projectName"]))
    if not pairs:
        raise ValueError("Empty collection")
    for matches, key in pairs:
        if len(matches) != 1:
            raise ValueError("Unmapped test instance")
        matches[0].instances.append(digest(key))
    for test in tests:
        test.collected = True


def metadata(path, desc):
    env = os.environ
    if env["GITHUB_EVENT_NAME"] != "pull_request":
        return github_payload(path, desc).model_dump(exclude={"description", "event"})
    event = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_text())
    pr = event["pull_request"]
    head = pr["head"]
    repo = env["GITHUB_REPOSITORY_ID"]
    ref = env["GITHUB_REF"]
    prefix = env["GITHUB_REPOSITORY"] + "/"
    workflow, _, trigger = env["GITHUB_WORKFLOW_REF"].partition("@")
    if (
        str(head["repo"]["id"]) != repo
        or str(pr["base"]["repo"]["id"]) != repo
        or not workflow.startswith(prefix)
        or trigger != ref
        or ref != f"refs/pull/{event['number']}/merge"
        or workflow[len(prefix) :] not in desc.workflows
        or head["sha"]
        != subprocess.check_output(
            ["git", "-C", str(path), "rev-parse", "--verify", "HEAD"], text=True, timeout=10
        ).strip()
    ):
        raise ValueError("Untrusted PR checkout")
    return {
        "github_id": repo,
        "branch": pr["base"]["ref"],
        "pr_number": event["number"],
        "workflow": workflow[len(prefix) :],
        "commit_sha": head["sha"],
        "run_number": int(env["GITHUB_RUN_NUMBER"]),
        "attempt": int(env["GITHUB_RUN_ATTEMPT"]),
    }


def changes(checkout, baseline, target):
    from aitp_protocol.snapshot import SHA, Changes
    from pydantic import TypeAdapter

    if not baseline:
        return None
    try:
        for value in (baseline, target):
            TypeAdapter(SHA).validate_python(value)
        raw = subprocess.check_output(
            [
                "git",
                "-C",
                str(checkout),
                "diff",
                "--no-ext-diff",
                "--no-renames",
                "--name-only",
                "-z",
                baseline,
                target,
                "--",
            ],
            timeout=20,
        )
        return Changes(baseline=baseline, paths=raw.decode().split("\0")[:-1])
    except (ValueError, subprocess.SubprocessError):
        # Never upload a truncated or filtered diff.
        return None


def sync(args):
    from .cli import api

    desc = scan(args.checkout, args.root, args.config)
    if not desc.roots or desc.issues:
        raise ValueError("Confirm scan scope first")
    source = metadata(args.checkout, desc) if args.upload else {}
    if (args.collection or args.cleanup_checks) and len(desc.roots) != 1:
        raise ValueError("Use one root per collection")
    for config in desc.roots:
        if config.framework == "unknown" or set(config.issues) - {"missing_report"}:
            raise ValueError("Unresolved discovery")
        index = Index(args.checkout, config)
        items = index.build()
        if args.cleanup_checks:
            checks = json.loads(args.cleanup_checks.read_text())
            if not isinstance(checks, dict) or not args.upload:
                raise ValueError("Expected CI cleanup evidence for upload")
            for item in items:
                if item.key in checks:
                    item.cleanup_check = CleanupCheck.model_validate(checks.pop(item.key))
            if checks:
                raise ValueError("Unknown symbol for cleanup proof")
        if args.collection:
            collected(config, items, args.collection)
        if len({s.key for s in items}) != len(items):
            raise ValueError("Ambiguous symbol identity")
        common = {
            "version": 1,
            "root": config.root,
            "framework": config.framework,
            "issues": sorted(set(index.issues)),
        }
        if not args.upload:
            print(
                json.dumps(
                    dict(**common, items=[dict(s.model_dump(), key=s.key) for s in items]),
                    ensure_ascii=False,
                )
            )
            continue
        common["changes"] = changes(
            args.checkout, getattr(args, "baseline", None), source["commit_sha"]
        )
        total = max(1, (len(items) + 19) // 20)
        for part in range(total):
            batch = Upload(
                **source, **common, total=total, part=part, items=items[part * 20 : (part + 1) * 20]
            )
            result = api("POST", f"repositories/{args.upload}/snapshots", json=batch.model_dump())
        print(json.dumps(result))
        if result["status"] != "published":
            return 2
    return 0
