import argparse
import io
import json
import os
import subprocess
import sys
import time
import uuid
import zipfile
from pathlib import Path

import httpx
from aitp_protocol.builds import Coordinate, JobUpload, OpenGroup

from .allure import collect, read_file


def api(method, path, **kwargs):
    base = os.environ["AITP_URL"].rstrip("/")
    url = httpx.URL(base)
    if url.scheme != "https" and not (
        url.scheme == "http" and url.host in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError("Use HTTPS")
    headers = {"Authorization": "Bearer " + os.environ["AITP_TOKEN"], **kwargs.pop("headers", {})}
    for attempt in range(4):
        try:
            response = httpx.request(
                method,
                base + "/api/v1/ci/" + path,
                headers=headers,
                timeout=30,
                trust_env=False,
                **kwargs,
            )
            if response.status_code < 500 or attempt == 3:
                return response.raise_for_status().json()
        except httpx.TransportError:
            if attempt == 3:
                raise
        time.sleep(2**attempt)


def metadata(github):
    env = os.environ
    if not github:
        return json.loads(env["AITP_META"])
    event = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_text())
    head = event.get("pull_request", {}).get("head", {})
    return {
        "repo": env["GITHUB_REPOSITORY"],
        "branch": head.get("ref", env["GITHUB_REF_NAME"]),
        "commit_sha": head.get("sha", env["GITHUB_SHA"]),
        "external_run_id": env["GITHUB_RUN_ID"],
        "attempt": int(env["GITHUB_RUN_ATTEMPT"]),
        "pr_number": event.get("pull_request", {}).get("number"),
        "environment": env.get("AITP_ENVIRONMENT", "default"),
    }


def build_key(m):
    return f"{m['repo']}:{m['external_run_id']}:{m.get('attempt', 1)}"


def entries(groups):
    for group in groups:
        yield from entries(group.get("suites", []))
        for spec in group.get("specs", []):
            for test in spec["tests"]:
                yield spec, test


def pack(report, directory, limit=20 * 1024**2):
    directory = directory.resolve()
    paths = set()
    for spec, test in entries(report["suites"]):
        for trial in test["results"]:
            safe = []
            for a in trial.get("attachments", []):
                if a.get("name") == "aitp-network":
                    safe.append(a)
                if trial["status"] == "passed" or not a.get("path"):
                    continue
                p = Path(a["path"])
                if p.is_symlink() or not p.is_file() or not p.resolve().is_relative_to(directory):
                    continue
                if p.name not in {"error-context.md", "trace.zip"} and p.suffix.lower() not in (
                    ".png",
                    ".jpg",
                    ".jpeg",
                ):
                    continue
                rel = p.resolve().relative_to(directory).as_posix()
                paths.add(rel)
                safe.append({"name": a["name"], "path": rel})
            trial["attachments"] = safe
            for field in ("stdout", "stderr", "steps", "errors"):
                trial.pop(field, None)
            if trial.get("error"):
                trial["error"] = {"message": str(trial["error"].get("message", ""))[:2048]}
    report.pop("config", None)
    report["errors"] = [{"global": True} for _ in report.get("errors", [])]
    if not paths:
        return None
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as z:
        for name in sorted(
            paths, key=lambda n: (2 if n.endswith(".zip") else int(not n.endswith(".md")), n)
        ):
            p = directory / name
            if (
                stream.tell()
                + p.stat().st_size
                + 2 * len(name.encode())
                + 512
                + len(z.filelist) * 256
                > limit
                or len(z.filelist) >= 300
            ):
                print("Attachment omitted due to size limit", file=sys.stderr)
                continue
            z.writestr(zipfile.ZipInfo(name), p.read_bytes())
    return stream.getvalue()


def output(name, value):
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a") as f:
            print(f"{name}={value}", file=f)


def comment(number, message):
    if not number or not os.getenv("GH_TOKEN"):
        return
    route = f"repos/{{owner}}/{{repo}}/issues/{int(number)}/comments"
    marker = "<!-- aitp-ci -->"

    def gh(*args):
        return subprocess.check_output(
            ["gh", "api", *args], text=True, stderr=subprocess.DEVNULL, timeout=15
        )

    try:
        items = json.loads(gh(route))
        existing = next(
            (
                i["id"]
                for i in items
                if i["user"]["login"] == "github-actions[bot]" and i["body"].startswith(marker)
            ),
            None,
        )
        url = f"repos/{{owner}}/{{repo}}/issues/comments/{existing}" if existing else route
        gh(
            url,
            "--method",
            "PATCH" if existing else "POST",
            "-f",
            "body=" + marker + "\n" + message,
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        print("PR comment unavailable", file=sys.stderr)


def open_group(args):
    meta = metadata(args.meta_from_github)
    meta.pop("environment", None)
    request = OpenGroup(repository_id=args.repository_id, **meta)
    result = api("POST", "build-groups", json=request.model_dump())
    output("group_id", result["id"])
    print(result["id"])
    return 0


def finalize(args):
    result = api(
        "POST",
        f"build-groups/{args.group_id}/finalize",
        json={"interrupted": args.interrupted, "runner_failed": args.runner_failed},
    )
    print(json.dumps(result, ensure_ascii=False))
    return int(result["status"] != "passed")


def coordinate(args):
    return Coordinate(job=args.job, matrix=json.loads(args.matrix), shard=args.shard)


def prepare(args):
    directory = args.results_dir
    key = coordinate(args).key
    directory.mkdir(parents=True, exist_ok=False)
    (directory / ".aitp-run").write_text(
        json.dumps({"group_id": args.group_id, "key": key, "started": time.time_ns() // 1_000_000})
    )
    return 0


def grouped_report(args, m):
    job = JobUpload(
        **coordinate(args).model_dump(),
        group_id=args.group_id,
        exit_code=args.exit_code,
        format=args.format,
        execution_url=args.execution_url,
        original_report_url=args.original_report_url,
    )
    directory = args.results_dir
    if directory.is_symlink():
        raise ValueError("Invalid run directory")
    marker = json.loads(read_file(directory / ".aitp-run", 1024))
    if marker["group_id"] != job.group_id or marker["key"] != job.key:
        raise ValueError("Wrong results directory")
    if job.format == "allure":
        data, archive = collect(directory, marker["started"])
        raw = data.model_dump_json().encode()
    else:
        path = args.report or directory / "aitp-report.json"
        if not path.resolve().is_relative_to(directory.resolve()):
            raise ValueError("Playwright report outside run directory")
        data = json.loads(read_file(path, 32 * 1024**2))
        archive = pack(data, directory)
        raw = json.dumps(data).encode()
    files = {"report": ("report.json", raw, "application/json")}
    if archive:
        files["artifacts"] = ("attachments.zip", archive, "application/zip")
    m.update(job.model_dump())
    result = api(
        "POST",
        "builds",
        headers={"Idempotency-Key": f"group:{job.group_id}:{job.key}"},
        data={"meta": json.dumps(m)},
        files=files,
    )
    output("build_id", result["build_id"])
    output("repairable_count", result["summary"]["repairable"])
    print(json.dumps({k: result[k] for k in ("build_id", "run_id", "summary", "gate")}))
    return args.exit_code or int(result["gate"]["should_fail"])


def report(args):
    m = metadata(args.meta_from_github)
    if (
        getattr(args, "group_id", None) is not None
        or getattr(args, "job", None)
        or getattr(args, "format", None) == "allure"
    ):
        return grouped_report(args, m)
    args.report = args.report or Path("aitp-report.json")
    data = json.loads(args.report.read_text())
    rows = list(entries(data["suites"]))
    failed = bool(
        data.get("errors")
        or not rows
        or any(
            t.get("status") == "unexpected"
            or not t["results"]
            or t["results"][-1]["status"] not in (t.get("expectedStatus", "passed"), "skipped")
            for _, t in rows
        )
    )
    archive = pack(data, args.results_dir)
    files = {"report": ("report.json", json.dumps(data).encode(), "application/json")}
    if archive:
        files["artifacts"] = ("attachments.zip", archive, "application/zip")
    try:
        result = api(
            "POST",
            "builds",
            headers={"Idempotency-Key": build_key(m)},
            data={"meta": json.dumps(m)},
            files=files,
        )
    except httpx.HTTPError as e:
        print("CI upload failed:", type(e).__name__, file=sys.stderr)
        if isinstance(e, httpx.HTTPStatusError) and e.response.status_code < 500:
            return 2
        return int(failed or args.exit_code != 0)
    gate = result["gate"]["should_fail"]
    url = os.environ["AITP_URL"].rstrip("/") + result["report_url"]
    summary = result["summary"]
    if args.exit_code and not any(summary[k] for k in ("failed", "error", "quarantined_failed")):
        # A worker may crash after writing a green report. Never mask a process failure.
        return 1
    output("build_id", result["build_id"])
    output("report_url", url)
    output("repairable_count", summary["repairable"])
    reasons = ", ".join(sorted({x["triage"]["category"] for x in result["failures"]}))
    msg = f"**AITP {'FAIL' if gate else 'PASS'}** · {summary['failed']} failed · {summary['flaky']} flaky · {summary['quarantined_failed']} isolated · {reasons} [Report]({url})"
    print(msg)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as f:
            print(msg, file=f)
    comment(m.get("pr_number"), msg)
    return int(gate)


def run(args):
    data = api(
        "POST",
        "runs",
        headers={"Idempotency-Key": os.getenv("AITP_RUN_KEY") or uuid.uuid4().hex},
        json={"suite": args.suite, "environment": args.environment},
    )
    print(data["report_url"])
    deadline = time.monotonic() + args.timeout
    while args.wait and data["status"] in ("queued", "running"):
        if time.monotonic() >= deadline:
            return 2
        time.sleep(2)
        data = api("GET", f"runs/{data['run_id']}")
    return int(args.wait and data["gate"]["should_fail"])


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(required=True)
    from aitp_ci.inspection import inspect

    cmd = commands.add_parser("inspect", help="Inspect a trusted checkout without running its code")
    cmd.add_argument("--checkout", type=Path, default=Path.cwd())
    cmd.add_argument(
        "--root", action="append", help="Limit discovery to this relative directory (repeatable)"
    )
    cmd.add_argument("--config", help="Relative path to JSON root overrides")
    cmd.add_argument(
        "--upload", type=int, metavar="REPOSITORY_ID", help="Send from a trusted GitHub workflow"
    )
    cmd.set_defaults(func=inspect)
    from aitp_ci.sync import sync

    cmd = commands.add_parser("sync", help="Index engineering symbols without executing tests")
    cmd.add_argument("--checkout", type=Path, default=Path.cwd())
    cmd.add_argument("--root", action="append")
    cmd.add_argument("--config")
    cmd.add_argument(
        "--collection", type=Path, help="Trusted isolated pytest or Playwright collection"
    )
    cmd.add_argument("--cleanup-checks", type=Path, help="Trusted CI proofs keyed by symbol hash")
    cmd.add_argument("--upload", type=int, metavar="REPOSITORY_ID")
    cmd.add_argument("--baseline")
    cmd.set_defaults(func=sync)
    cmd = commands.add_parser("open-group")
    cmd.add_argument("--repository-id", type=int, required=True)
    cmd.add_argument("--meta-from-github", action="store_true")
    cmd.set_defaults(func=open_group)
    cmd = commands.add_parser("finalize")
    cmd.add_argument("--group-id", type=int, required=True)
    cmd.add_argument("--interrupted", action="store_true")
    cmd.add_argument("--runner-failed", action="store_true")
    cmd.set_defaults(func=finalize)

    def job_command(name, func):
        cmd = commands.add_parser(name)
        cmd.add_argument("--group-id", type=int, required=name == "prepare")
        cmd.add_argument("--job", required=name == "prepare")
        cmd.add_argument("--matrix", default="{}")
        cmd.add_argument("--shard", type=int, default=1)
        cmd.add_argument("--results-dir", type=Path, default=Path("test-results"))
        cmd.set_defaults(func=func)
        return cmd

    job_command("prepare", prepare)
    cmd = job_command("report", report)
    cmd.add_argument("--format", choices=["playwright-json", "allure"], default="playwright-json")
    cmd.add_argument("--execution-url")
    cmd.add_argument("--original-report-url")
    cmd.add_argument("--report", type=Path)
    cmd.add_argument("--meta-from-github", action="store_true")
    cmd.add_argument("--exit-code", type=int)
    cmd.set_defaults(func=report)
    cmd = commands.add_parser("run")
    cmd.add_argument("--suite", required=True)
    cmd.add_argument("--environment")
    cmd.add_argument("--wait", action="store_true")
    cmd.add_argument("--timeout", type=int, default=900)
    cmd.set_defaults(func=run)
    from aitp_ci import regression

    cmd = commands.add_parser("regression")
    cmd.add_argument("repository", type=int)
    cmd.add_argument("id", type=int)
    cmd.add_argument("--lease", type=Path, required=True)
    cmd.add_argument("--group", type=int)
    cmd.set_defaults(func=regression.command)
    from aitp_ci.shared import execute, submit

    cmd = commands.add_parser("repair-execute")
    cmd.add_argument("folder", type=Path)
    cmd.set_defaults(func=execute)
    cmd = commands.add_parser("repair-review")
    cmd.add_argument("folder", type=Path)
    cmd.set_defaults(func=submit)
    from aitp_ci.repair import command

    cmd = commands.add_parser("repair")
    cmd.add_argument("--build-id", type=int, required=True)
    cmd.add_argument("--output", type=Path)
    cmd.add_argument("--max-layer", choices=["L1", "L2"], default="L1")
    cmd.add_argument("--no-pr", action="store_true")
    cmd.set_defaults(func=command)
    args = parser.parse_args()
    try:
        return args.func(args)
    except (
        httpx.HTTPError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        RecursionError,
        OSError,
        SyntaxError,
        subprocess.SubprocessError,
    ) as exc:
        print("AITP command failed:", type(exc).__name__, file=sys.stderr)
        return getattr(args, "exit_code", None) or 2


if __name__ == "__main__":
    sys.exit(main())
