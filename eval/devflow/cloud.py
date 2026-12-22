"""Protected main workflow. Only immutable selections enter the test command."""

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import httpx
from aitp_ci.allure import collect
from aitp_ci.cli import api
from aitp_ci.indexer import Index
from aitp_ci.inspection import github_payload, scan
from aitp_ci.regression import selectors
from aitp_ci.sync import changes, collected
from aitp_protocol.inspection import ReportLocation
from evidence import extract

env = os.environ
tmp = Path(env["RUNNER_TEMP"])
repo = Path.cwd()
rid = int(env["AITP_REPOSITORY_ID"])
base = f"repositories/{rid}"
task = env["TASK"]
limited = bool(task and task == env.get("LIMITED_TASK"))
drill = limited or bool(task and task == env.get("DRILL_TASK"))
endpoint = f"{base}/regressions/{int(task)}" if task else ""
roots = ["tests/api", "tests/e2e"]
grant = tmp / "grant.json"
folder = tmp / "candidate"


def export(key, value):
    with open(env["GITHUB_ENV"], "a") as f:
        print(f"{key}={value}", file=f)


def source():
    desc = scan(repo, roots)
    for cfg in desc.roots:
        cfg.cleanup = "disposable"
        if cfg.framework == "playwright":
            cfg.reports.append(
                ReportLocation(
                    format="playwright-json", path="tests/e2e/test-results/aitp.json"
                )
            )
            cfg.issues = [i for i in cfg.issues if i != "missing_report"]
    payload = github_payload(repo, desc)
    if payload.branch != "main" or payload.workflow != ".github/workflows/aitp.yml":
        raise ValueError("Unexpected workflow")
    return payload


def sync():
    info = source()
    before = json.loads(Path(env["GITHUB_EVENT_PATH"]).read_text()).get("before")
    if info.event == "workflow_dispatch":
        parent = subprocess.run(
            ["git", "rev-parse", "--verify", "HEAD^"],
            check=False,
            capture_output=True,
            text=True,
        )
        before = parent.stdout.strip() if not parent.returncode else None
    diff = changes(repo, before, info.commit_sha)
    api("POST", base + "/inspect", json=info.model_dump())
    for cfg in info.description.roots:
        index = Index(repo, cfg)
        items = index.build()
        collected(cfg, items, tmp / cfg.framework)
        for i in range(0, len(items), 20):
            batch = dict(
                info.model_dump(exclude={"event", "description"}),
                version=1,
                changes=diff.model_dump() if diff else None,
                root=cfg.root,
                framework=cfg.framework,
                part=i // 20,
                total=(len(items) + 19) // 20,
                issues=sorted(index.issues),
                items=[x.model_dump() for x in items[i : i + 20]],
            )
            progress = api("POST", base + "/snapshots", json=batch)
        print(cfg.root, progress["status"], sum(len(x.instances) for x in items))
        if progress["status"] != "published":
            raise RuntimeError("Unpublished snapshot")


def claim():
    runner = dict(
        source().model_dump(exclude={"description"}), run_id=int(env["GITHUB_RUN_ID"])
    )
    data = api("POST", endpoint + "/claim", json=runner)
    if data["workdir"] not in roots or data["selection"]["root"] != data["workdir"]:
        raise ValueError("Unexpected working directory")
    grant.touch(mode=0o600, exist_ok=False)
    grant.write_text(json.dumps(dict(runner, lease=data["lease"])))
    (tmp / "args").write_text(json.dumps(selectors(data["selection"], data["workdir"])))
    export("ROOT", data["workdir"])


def run():
    args = json.loads((tmp / "args").read_text())
    cwd = repo / env["ROOT"]
    if env["ROOT"] == "tests/e2e":
        flags = ["--retries=2"]
        if drill:
            if len(args) != 3 or any("auth" not in x for x in args):
                raise ValueError("Drill requires the auth file")
            web = tmp / "login-variant"
            shutil.copytree(
                repo / "web", web, ignore=shutil.ignore_patterns("node_modules")
            )
            (web / "node_modules").symlink_to(
                repo / "web/node_modules", target_is_directory=True
            )
            page = web / "src/pages/AuthPage.jsx"
            old = '<button className="primary-button auth-submit"'
            if page.read_text().count(old) != 1:
                raise ValueError("Unexpected login form")
            page.write_text(
                page.read_text().replace(old, old + ' aria-label="登录账号"')
            )
            (cwd / "aitp-drill.config.ts").write_text(
                'import config from "./playwright.config";\n'
                "config.webServer[1].cwd = " + json.dumps(str(web)) + ";\n"
                "config.use.actionTimeout=4500; export default config;\n"
            )
            flags.append("--config=aitp-drill.config.ts")
        proc = subprocess.run(
            ["node_modules/.bin/playwright", "test", "--reporter=json", *flags, *args],
            check=False,
            env=dict(env, PLAYWRIGHT_JSON_OUTPUT_FILE=str(repo / "aitp-report.json")),
            cwd=cwd,
        )
        extract(repo / "aitp-report.json", cwd / "test-results")
    else:
        binary = tmp / "server"
        subprocess.run(["go", "build", "-o", binary, "./cmd/server"], check=True)
        settings = dict(
            env,
            APP_ENV="test",
            AUTO_MIGRATE="true",
            HTTP_ADDR=":8080",
            MYSQL_DSN="devflow:devflow@tcp(127.0.0.1:3307)/devflow?charset=utf8mb4&parseTime=True&loc=Local",
            REDIS_ADDR="127.0.0.1:6379",
            JWT_SECRET=os.urandom(32).hex(),
            DEVFLOW_BASE_URL="http://127.0.0.1:8080",
            CHAOSLAB_RUN_ID=env["GITHUB_RUN_ID"],
        )
        server = subprocess.Popen(
            [binary], env=settings, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        try:
            for _ in range(60):
                try:
                    if httpx.get(settings["DEVFLOW_BASE_URL"] + "/healthz").is_success:
                        break
                except httpx.HTTPError:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError("API unavailable")
            pytest = ["python", "-m", "pytest", "-o", "addopts=--tb=short"]
            if not args or any(
                "test_probe.py::test_notify_exactly_once" in a
                or "test_probe.py::test_probe_hot_feed" in a
                for a in args
            ):
                probe = [*pytest, "tests/test_probe.py::test_probe_like_notification"]
                subprocess.run(
                    probe,
                    env=dict(settings, CHAOSLAB_PHASE="baseline"),
                    cwd=cwd,
                    check=True,
                )
                redis = env["REDIS_CONTAINER"]
                subprocess.run(["docker", "stop", redis], check=True)
                try:
                    settings.update(
                        CHAOSLAB_FAULT_START=datetime.now(UTC).isoformat(),
                        CHAOSLAB_PHASE="fault",
                    )
                    subprocess.run(probe, env=settings, cwd=cwd, check=True)
                finally:
                    subprocess.run(["docker", "start", redis], check=True)
                settings.update(
                    CHAOSLAB_FAULT_END=datetime.now(UTC).isoformat(),
                    CHAOSLAB_PHASE="recovery",
                )
            start = time.time_ns() // 1000000
            proc = subprocess.run(
                [*pytest, "--alluredir", tmp / "allure", *args],
                check=False,
                cwd=cwd,
                env=settings,
            )
            (tmp / "api.json").write_text(
                collect(tmp / "allure", start)[0].model_dump_json()
            )
        finally:
            server.terminate()
            server.wait(timeout=10)
    (tmp / "exit").write_text(str(proc.returncode))
    return proc.returncode


def upload():
    github = env["GITHUB_REPOSITORY"]
    meta = {
        "repo": github,
        "branch": "main",
        "commit_sha": env["GITHUB_SHA"],
        "external_run_id": env["GITHUB_RUN_ID"],
        "attempt": int(env["GITHUB_RUN_ATTEMPT"]),
    }
    gid = api("POST", "build-groups", json=dict(meta, repository_id=rid))["id"]
    export("GROUP", gid)
    failed = True
    try:
        ui = env["ROOT"] == "tests/e2e"
        report = repo / "aitp-report.json" if ui else tmp / "api.json"
        fields = dict(
            meta,
            group_id=gid,
            job="ui" if ui else "api",
            format="playwright-json" if ui else "allure",
            exit_code=int((tmp / "exit").read_text()),
            execution_url=f"https://github.com/{github}/actions/runs/{env['GITHUB_RUN_ID']}",
        )
        if drill:
            fields["environment"] = (
                "login-limited-drill" if limited else "login-locator-drill"
            )
        result = api(
            "POST",
            "builds",
            headers={"Idempotency-Key": f"native-{gid}"},
            data={"meta": json.dumps(fields)},
            files={"report": ("report.json", report.read_bytes(), "application/json")},
        )
        export("BUILD", result["build_id"])
        print("AITP run", result["run_id"], result["summary"])
        failed = False
    finally:
        api("POST", f"build-groups/{gid}/finalize", json={"runner_failed": failed})


def close():
    result = api(
        "POST",
        endpoint + "/report",
        json=dict(json.loads(grant.read_text()), group_id=int(env["GROUP"])),
    )
    print("Regression", task, result["status"])
    return int(result["status"] != "passed")


def repair():
    from aitp_ci.repair import repair as propose

    args = SimpleNamespace(
        build_id=int(env["BUILD"]), no_pr=True, output=folder, max_layer="L1"
    )
    if limited:
        # Keep the original uploaded report intact. Bound the model input to
        # the prefix before the submit button, simulating a truncated accessibility attachment.
        from evidence import limit_snapshot

        limit_snapshot(repo / "aitp-report.json")
    result = asyncio.run(propose(args))
    if limited and result and not folder.exists():
        from functools import partial
        from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
        from threading import Thread

        dist = tmp / "login-variant/dist"
        if not (dist / "index.html").is_file():
            raise ValueError("Missing login preview")

        class Preview(SimpleHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/login":
                    self.path = "/index.html"
                super().do_GET()

        handler = partial(Preview, directory=str(dist))
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            env["AITP_TARGET_BASE"] = f"http://127.0.0.1:{server.server_port}"
            env["AITP_PREVIEW_URL"] = env["AITP_TARGET_BASE"] + "/login"
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                args.max_layer = "L2"
                result = asyncio.run(propose(args))
            finally:
                server.shutdown()
    if folder.exists():
        export("CANDIDATE", "yes")
    return result


def verify():
    from aitp_ci.shared import execute

    code = execute(SimpleNamespace(folder=folder, login_drill=drill))
    if code:
        return code
    # The service containers belong only to this one GitHub-hosted job.
    ids = [env["MYSQL_CONTAINER"], env["REDIS_CONTAINER"]]
    for cid in ids:
        if len(cid) != 64 or not all(c in "0123456789abcdef" for c in cid):
            raise ValueError("Unknown service")
    subprocess.run(["docker", "stop", *ids], check=True)
    states = subprocess.check_output(
        ["docker", "inspect", "--format", "{{.State.Running}}", *ids], text=True
    )
    if states.split() != ["false", "false"]:
        raise RuntimeError("Ephemeral services still running")
    manifest = json.loads((folder / "manifest.json").read_bytes())
    cleanup = {k: manifest[k] for k in ("candidate_sha256", "baseline", "item")}
    cleanup.update(result="verified", residue="none", services=ids)
    (folder / "cleanup.json").write_text(json.dumps(cleanup))


def review():
    from aitp_ci.shared import submit

    return submit(SimpleNamespace(folder=folder))


if __name__ == "__main__":
    raise SystemExit(
        {
            "sync": sync,
            "claim": claim,
            "run": run,
            "upload": upload,
            "close": close,
            "repair": repair,
            "verify": verify,
            "review": review,
        }[sys.argv[1]]()
    )
