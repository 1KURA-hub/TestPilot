"""Runner-controlled Docker validation. Checkout data never supplies commands or mounts."""

import asyncio
import json
import os
import re
import subprocess
import tempfile
import zipfile
from hashlib import sha256
from pathlib import Path

from aitp_protocol.generation import Check, Evidence

from .generation import RunnerLease
from .inspection import EXCLUDED, Checkout
from .isolation import Adapter, Isolation
from .native import prepare, require


def docker(*args, timeout=30):
    return subprocess.run(
        ["docker", *args], capture_output=True, text=True, timeout=timeout, check=False
    )


def exists(name):
    result = docker(
        "container", "ls", "-a", "--format", "{{.Names}}", "--filter", "name=^/" + name + "$"
    )
    result.check_returncode()
    return name in result.stdout.splitlines()


def remove(name):
    if exists(name):
        docker("rm", "-fv", name).check_returncode()


def container(create):
    return Adapter(create, remove, exists)


def stage(checkout, config, folder, sha):
    """Read Git objects, never ignored local files, filters, symlinks or a moving HEAD."""
    require(re.fullmatch("[a-f0-9]{40}", sha))
    src = Checkout(checkout)
    ui = config.framework == "playwright"
    root = Path(".") if ui else Path(config.workdir)
    require(ui or root.is_relative_to(config.root))

    def git(*args):
        return subprocess.check_output(
            ["git", "--no-replace-objects", "--literal-pathspecs", "-C", src.base, *args],
            timeout=15,
        )

    require(git("rev-parse", "HEAD").decode().strip() == sha, "Stale HEAD")
    entries = git("ls-tree", "-r", "-z", "-l", sha, "--", str(root)).split(b"\0")
    budget = (64 if ui else 8) * 1024 * 1024
    for item in filter(None, entries):
        meta, raw = item.split(b"\t", 1)
        mode, kind, obj, size = meta.split()
        path = Path(raw.decode())
        rel = path.relative_to(root)
        if any(p.startswith(".") or p.lower() in EXCLUDED | {"results"} for p in rel.parts):
            continue
        if ui and (
            path.suffix.lower() in {".pem", ".key", ".p12", ".pfx", ".env"} or ".env." in path.name
        ):
            continue
        if (
            not ui
            and path.suffix != ".py"
            and rel.as_posix()
            not in (
                "pytest.ini",
                "pyproject.toml",
                "setup.cfg",
            )
        ):
            continue
        require(not re.search("credential|secret|password", path.stem, re.I))
        require(
            mode in (b"100644", b"100755")
            and kind == b"blob"
            and int(size) <= min(budget, 4194304 if ui else 524288)
        )
        budget -= int(size)
        dest = folder / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as out:
            out.write(git("cat-file", "blob", obj.decode()))
        if ui and mode == b"100755":
            dest.chmod(0o755)
    return folder / root


def artifact(directory, candidate, checks):
    path = directory / "candidate.zip"
    with path.open("xb") as out:
        os.fchmod(out.fileno(), 0o600)
        with zipfile.ZipFile(out, "w") as archive:
            archive.writestr(str(candidate.target), candidate.source)
            archive.writestr("evidence.json", json.dumps(checks, sort_keys=True))
    return sha256(path.read_bytes()).hexdigest()


class Sandbox:
    """image, optional vendor directory and service adapters come from trusted CI only."""

    def __init__(self, image, vendor=None):
        self.image = image
        self.vendor = vendor

    def namespace(self, name):
        docker(
            "run",
            "--network",
            "none",
            "--name",
            name,
            "--read-only",
            "--cap-drop=ALL",
            "--memory=64m",
            "--pids-limit=16",
            "-d",
            "--entrypoint",
            "sleep",
            self.image,
            "1800",
        ).check_returncode()
        return name

    def check(self, run, folder, candidate, phase):
        name = run.create("probe")
        target = candidate.regression if phase == "regression" else str(candidate.target)
        probe = Path(__file__).with_name("pytest_probe.py")
        mounts = ["-v", f"{folder}:/work:ro", "-v", f"{probe}:/probe.py:ro"]
        if self.vendor:
            mounts += ["-v", f"{self.vendor}:/vendor:ro", "-e", "PYTHONPATH=/vendor"]
        proc = docker(
            "run",
            "--name",
            name,
            "--network",
            "container:" + run.environment,
            "--read-only",
            "--cap-drop=ALL",
            "--security-opt=no-new-privileges",
            "--user",
            "65534:65534",
            "--memory=384m",
            "--cpus=1",
            "--pids-limit=64",
            "--tmpfs",
            "/tmp:rw,noexec,size=64m",
            *mounts,
            "-w",
            "/work",
            "-e",
            "PYTEST_DISABLE_PLUGIN_AUTOLOAD=1",
            "-e",
            "HOME=/tmp",
            "--entrypoint",
            "python",
            self.image,
            "-B",
            "/probe.py",
            phase,
            target,
            candidate.diff.fixture,
            str(candidate.diff.expected_status),
            timeout=60,
        )
        lines = proc.stdout.splitlines()
        if not lines or not lines[-1].startswith("AITP_RESULT="):
            return Check(
                exit_code=proc.returncode,
                collected=0,
                passed=0,
                skipped=0,
                retries=0,
                failure="runner",
            )
        result = Check.model_validate_json(lines[-1].removeprefix("AITP_RESULT="))
        require(result.exit_code == proc.returncode, "Inconsistent exit code")
        return result

    @staticmethod
    def recover(private):
        names = ("environment", "probe", "database", "server")
        return Isolation(
            private / "resources.db", {name: container(None) for name in names}
        ).recover()

    def validate(self, lease, checkout, config, private, services=None, provision=None):
        require(
            not private.resolve().is_relative_to(checkout.resolve()),
            "Private storage must be outside checkout",
        )
        require(
            isinstance(lease, RunnerLease)
            and lease.task["request"]["commit_sha"] == lease._lease.commit_sha
        )
        private.mkdir(mode=0o700, parents=True, exist_ok=False)
        handlers = dict(services or {})
        handlers.update(environment=container(self.namespace), probe=container(lambda name: name))
        run = Isolation(private / "resources.db", handlers)
        data = dict(
            candidate_sha256=None,
            artifact_sha256=None,
            added_lines=0,
            collection=None,
            project_exit_code=None,
            targets=[],
            regression=None,
            counterexample=None,
            interruption=None,
        )
        candidate = None
        try:
            with run, tempfile.TemporaryDirectory(dir=private) as tmp:
                lease.renew("generating")
                folder = stage(checkout, config, Path(tmp), lease._lease.commit_sha)
                candidate = asyncio.run(prepare(lease, Path(tmp), config))
                lease.renew("generating")
                with (folder / candidate.target).open("x") as f:
                    f.write(candidate.source)
                folder.chmod(0o755)
                data.update(
                    candidate_sha256=candidate.sha,
                    diff=candidate.diff.model_dump(),
                    added_lines=len(candidate.source.splitlines()),
                )
                if provision:
                    provision(run)
                for phase in [
                    "collecting",
                    "checking",
                    "validating",
                    "validating",
                    "validating",
                    "regression",
                    "counterexample",
                ]:
                    lease.renew(phase)
                    check = self.check(run, folder, candidate, phase)
                    raw = check.model_dump()
                    if phase == "checking":
                        data["project_exit_code"] = check.exit_code
                        if check.failure or not check.collected or check.skipped:
                            break
                    elif phase == "collecting":
                        data["collection"] = raw
                        if check.collected != 1 or check.failure or check.skipped:
                            break
                    elif phase == "validating":
                        data["targets"].append(raw)
                        if not check.passed_all(1):
                            break
                    else:
                        data[phase] = raw
                    if check.exit_code:
                        break
                lease.renew("cleanup")
        except (TimeoutError, subprocess.TimeoutExpired):
            data["interruption"] = "timeout"
        except KeyboardInterrupt:
            data["interruption"] = "interrupted"
        except Exception as exc:
            # Do not export raw repository errors or secrets.
            data["interruption"] = "runner"
            print("Runner failure", type(exc).__name__)
        data.update(
            registered_count=run.registered_count, cleanup=[x.model_dump() for x in run.cleanup]
        )
        if candidate:
            try:
                data["artifact_sha256"] = artifact(private, candidate, data)
            except OSError:
                data["interruption"] = "runner"
        return lease.report(Evidence(**data))


def main():
    """Manual trusted workflow for self-contained pytest projects."""
    import argparse

    from .inspection import scan
    from .native import only

    parser = argparse.ArgumentParser()
    parser.add_argument("--checkout", type=Path, required=True)
    parser.add_argument("--repository", type=int, required=True)
    parser.add_argument("--generation", type=int, required=True)
    parser.add_argument("--attempt", type=int, required=True)
    parser.add_argument("--private", type=Path, required=True)
    parser.add_argument("--config")
    args = parser.parse_args()
    description = scan(args.checkout, config=args.config)
    lease = RunnerLease(args.repository, args.generation, args.attempt, args.checkout, description)
    config = only(
        x
        for x in description.roots
        if x.root == lease.task["request"]["root"]
        and x.framework == lease.task["request"]["framework"]
    )
    if config.framework == "playwright":
        from .playwright_native import PlaywrightSandbox

        sandbox = PlaywrightSandbox(
            os.environ["AITP_PLAYWRIGHT_IMAGE"], Path(os.environ["AITP_NODE_MODULES"])
        )
    else:
        sandbox = Sandbox(os.environ["AITP_PYTEST_IMAGE"])
    result = sandbox.validate(lease, args.checkout, config, args.private)
    status = result["attempts"][-1]["status"]
    print(status)
    return 0 if status == "verified" else 1


if __name__ == "__main__":
    raise SystemExit(main())
