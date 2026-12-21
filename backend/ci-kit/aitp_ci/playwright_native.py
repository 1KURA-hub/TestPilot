"""Only trusted CI may instantiate the sandbox. Repository processes run offline."""

import json
import re
import subprocess
import tempfile
from fnmatch import fnmatchcase
from hashlib import sha256
from pathlib import Path

from aitp_protocol.generation import ApprovedNative, Check, Evidence, PlaywrightIntent

from .cli import entries
from .generation import RunnerLease
from .indexer import Index
from .isolation import Isolation
from .native import Candidate, require
from .validation import Sandbox, artifact, container, stage


def bindings(task, folder, config):
    approval = task["approval"]
    evidence = approval["evidence"]
    req = task["request"]
    approved = ApprovedNative.model_validate(evidence["native"])
    intent = approved.intent
    target = Path(req["target_path"])
    require(
        isinstance(intent, PlaywrightIntent)
        and approval["status"] == "confirmed"
        and approval["action"] == "confirm"
        and not task["stale"]
        and not evidence["blockers"]
        and task["attempts"][-1]["status"] == "generating"
        and req["framework"] == config.framework == "playwright"
        and config.root == req["root"]
        and (intent.track or config.cleanup == "read_only")
        and set(intent.selected()) <= set(evidence["design"]["symbol_ids"])
        and [e["expected"] for e in evidence["design"]["expectations"]] == [str(intent.expected)]
    )
    index = Index(folder, config)
    symbols = index.build()
    require(
        not index.issues
        and target.suffix == ".ts"
        and target.is_relative_to(config.workdir)
        and any(target.is_relative_to(p) for p in config.case_paths)
        and any(fnmatchcase(target.name, p) for p in config.discovery)
        and not any(p.startswith(".") for p in target.parts)
        and index.checkout.path(target.parent).is_dir()
        and not index.checkout.path(target).exists()
    )
    prefix = str(task["snapshot_id"]) + "-"
    by_id = {prefix + x.key: x for x in symbols}
    require(
        len(by_id) == len(symbols)
        and {*intent.selected(), intent.regression} <= approved.hashes.keys()
    )
    pinned = {}
    for sid, h in approved.hashes.items():
        x = by_id[sid]
        require(x.content_hash == h and not x.unresolved)
        if x.kind != "test":
            require(all(prefix + k in approved.hashes for k in x.dependencies))
        pinned[sid] = {"path": x.path, "name": x.name, "line": x.line}
    old = by_id[intent.regression]
    title = f"aitp scenario {task['scenario_id']} version {approval['version']}"
    require(
        old.kind == "test"
        and not old.parameterized
        and " / " not in old.name
        and by_id[intent.entry].key in old.dependencies
        and by_id[intent.fixture].key in old.dependencies
        and sum(x.kind == "test" and x.name == old.name for x in symbols) == 1
        and not any(x.kind == "test" and x.name == title for x in symbols)
    )
    return {"target": str(target), "title": title, "intent": intent.model_dump(), "symbols": pinned}


def result(report, code, phase, path, title, assertion_line=None):
    rows = list(entries(report.get("suites", [])))
    check = Check(
        exit_code=code, collected=len(rows), passed=0, skipped=0, retries=0, failure="runner"
    )
    if report.get("errors") or len(rows) != 1:
        return check, "preview" if not rows and code else "collection"
    spec, test = rows[0]
    file = Path(report["config"]["rootDir"]) / spec["file"]
    if file != Path("/work") / path or spec["title"] != title or test["expectedStatus"] != "passed":
        return check, "collection"
    runs = test["results"]
    check.retries = max(0, len(runs) - 1)
    if phase == "collecting":
        if not code and not runs:
            check.failure = None
            return check, None
        return check, "collection"
    if len(runs) != 1 or runs[0]["retry"]:
        return check, "runner"
    run = runs[0]
    if run["status"] == "passed" and not code and not run.get("errors"):
        check.passed = 1
        check.failure = None
        return check, None
    check.skipped = int(run["status"] == "skipped")
    errors = run.get("errors", [])
    if (
        code == 1
        and run["status"] == "failed"
        and len(errors) == 1
        and assertion_line
        and errors[0].get("location", {}).get("line") == assertion_line
        and "AITP reviewed outcome" in errors[0].get("message", "")
        and errors[0].get("location", {}).get("file") == str(file)
    ):
        check.failure = "assertion"
        return check, "assertion"
    return check, "action"


def private_file(output, path, limit):
    require(
        path.resolve() == path
        and path.is_relative_to(output)
        and path.is_file()
        and path.stat().st_size <= limit
        and path.stat().st_nlink == 1
    )
    return path.read_bytes()


class PlaywrightSandbox(Sandbox):
    def __init__(self, image, vendor, node="node", residue=None):
        super().__init__(image, vendor.resolve(strict=True))
        self.node = node
        self.residue = residue

    def execute(self, run, folder, cwd, output, args, payload=None):
        name = run.create("probe")
        output.mkdir(mode=0o700)
        output.chmod(0o777)
        compiler = Path(__file__).with_name("playwright_ast.cjs").resolve()
        cmd = [
            "docker",
            "run",
            "-i",
            "--name",
            name,
            "--network",
            "none",
            "--init",
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user",
            "65534:65534",
            "--memory=1400m",
            "--cpus=2",
            "--pids-limit=192",
            "--shm-size=256m",
            "--tmpfs",
            "/tmp:rw,size=256m",
            "-v",
            f"{folder}:/work:ro",
            "-v",
            f"{self.vendor}:/node_modules:ro",
            "-v",
            f"{compiler}:/adapter.cjs:ro",
            "-v",
            f"{output}:/out",
            "-w",
            str(Path("/work") / cwd),
            "-e",
            "HOME=/tmp",
            "-e",
            "CI=1",
            "-e",
            "PLAYWRIGHT_JSON_OUTPUT_FILE=/out/report.json",
            "-e",
            "PATH="
            + str(Path(self.node).parent)
            + ":/node_modules/.bin:/usr/local/bin:/usr/bin:/bin",
            "--entrypoint",
            self.node,
            self.image,
            *args,
        ]
        return subprocess.run(
            cmd,
            check=False,
            input=json.dumps(payload) if payload else "",
            text=True,
            capture_output=True,
            timeout=85,
        )

    def validate(self, lease, checkout, config, private):
        require(
            isinstance(lease, RunnerLease)
            and lease.task["id"] == lease._lease.generation_id
            and lease.task["request"]["commit_sha"] == lease._lease.commit_sha
            and not private.resolve().is_relative_to(checkout.resolve())
        )
        private = private.resolve()
        private.mkdir(mode=0o700, parents=True, exist_ok=False)
        run = Isolation(
            private / "resources.db",
            {"environment": container(self.namespace), "probe": container(lambda n: n)},
        )
        data = {
            "candidate_sha256": None,
            "artifact_sha256": None,
            "added_lines": 0,
            "collection": None,
            "project_exit_code": None,
            "targets": [],
            "regression": None,
            "counterexample": None,
            "interruption": None,
            "ui": [],
        }
        candidate = None
        try:
            with run, tempfile.TemporaryDirectory(dir=private) as tmp:
                lease.renew("generating")
                folder = stage(checkout, config, Path(tmp), lease._lease.commit_sha)
                folder.chmod(0o755)
                data["ui_blocker"] = "binding"
                payload = bindings(lease.task, folder, config)
                intent = PlaywrightIntent.model_validate(payload["intent"])
                if intent.track and self.residue is None:
                    data["ui_blocker"] = "missing_residue_probe"
                    raise ValueError("Server check required")
                old = payload["symbols"][intent.regression]
                proc = self.execute(
                    run,
                    folder,
                    config.workdir,
                    folder.parent / "compiler",
                    ["/adapter.cjs"],
                    payload,
                )
                proc.check_returncode()
                rendered = json.loads(proc.stdout)
                data["ui_blocker"] = None
                candidate = Candidate(
                    Path(payload["target"]), old["path"], rendered["source"], intent.summary()
                )
                assertion_line = next(
                    i
                    for i, line in enumerate(candidate.source.splitlines(), 1)
                    if line.strip().startswith("expect(actual,")
                )
                target = folder / candidate.target
                with target.open("x") as f:
                    f.write(candidate.source)
                data.update(
                    candidate_sha256=candidate.sha,
                    diff=candidate.diff.model_dump(),
                    added_lines=len(candidate.source.splitlines()),
                )
                for num, phase in enumerate(
                    [
                        "collecting",
                        "checking",
                        *(["validating"] * 3),
                        "regression",
                        "counterexample",
                    ]
                ):
                    lease.renew(phase)
                    output = private / f"pass-{num}"
                    if phase == "checking":
                        proc = self.execute(
                            run,
                            folder,
                            config.workdir,
                            output,
                            [
                                "/node_modules/typescript/bin/tsc",
                                "--noEmit",
                                "--incremental",
                                "false",
                            ],
                        )
                        data["project_exit_code"] = proc.returncode
                        if proc.returncode:
                            break
                        continue
                    if phase == "counterexample":
                        target.write_text(rendered["negative"])
                    path, title = (
                        (old["path"], old["name"])
                        if phase == "regression"
                        else (payload["target"], payload["title"])
                    )
                    args = [
                        "/node_modules/@playwright/test/cli.js",
                        "test",
                        re.escape("/" + path) + "$",
                        "--grep",
                        re.escape(title) + "$",
                        "--workers=1",
                        "--forbid-only",
                        "--retries=0",
                        "--repeat-each=1",
                        "--reporter=json",
                        "--output=/out/results",
                    ]
                    if phase == "collecting":
                        args.append("--list")
                    ui = {"phase": phase, "report_sha256": None, "failure_step": "runner"}
                    data["ui"].append(ui)
                    try:
                        proc = self.execute(run, folder, config.workdir, output, args)
                    finally:
                        if intent.track and phase != "collecting":
                            ui["residue"] = "unknown"
                            try:
                                ui["residue"] = self.residue(output)
                            except (OSError, ValueError):
                                pass
                    report = {}
                    if (output / "report.json").exists():
                        raw = private_file(output, output / "report.json", 16 * 1024**2)
                        ui["report_sha256"] = sha256(raw).hexdigest()
                        report = json.loads(raw)
                    check, ui["failure_step"] = result(
                        report,
                        proc.returncode,
                        phase,
                        path,
                        title,
                        assertion_line if phase != "regression" else None,
                    )
                    if phase == "validating":
                        data["targets"].append(check)
                    else:
                        data["collection" if phase == "collecting" else phase] = check
                    if check.failure:
                        for png in output.glob("results/*/*.png"):
                            raw = private_file(output, png, 8 * 1024**2)
                            if raw.startswith(b"\x89PNG\r\n\x1a\n"):
                                key = sha256(raw).hexdigest()
                                (private / (key + ".png")).write_bytes(raw)
                                ui["screenshot_sha256"] = key
                                break
                    if check.failure or check.exit_code or ui.get("residue", "absent") != "absent":
                        break
                lease.renew("cleanup")
        except subprocess.TimeoutExpired:
            data["interruption"] = "timeout"
        except KeyboardInterrupt:
            data["interruption"] = "interrupted"
        except Exception as exc:  # noqa: BLE001 - always report after isolation cleanup
            if not data.get("ui_blocker"):
                data["interruption"] = "runner"
            print("UI verification stopped", type(exc).__name__)
        data.update(registered_count=run.registered_count, cleanup=run.cleanup)
        if candidate:
            try:
                data["artifact_sha256"] = artifact(
                    private, candidate, Evidence(**data).model_dump()
                )
            except OSError:
                data["interruption"] = "runner"
        return lease.report(Evidence(**data))
