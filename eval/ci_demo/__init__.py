"""Local integration harness. Only use a dedicated sandbox and short-lived token."""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from secrets import token_hex

import httpx

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT.parent / "backend/ci-kit/examples/github-demo"


class Demo:
    def __init__(self):
        self.temp = tempfile.TemporaryDirectory()
        self.work = Path(self.temp.name).resolve()
        self.repo = "evaluation/" + token_hex(6)
        self.client = httpx.Client(
            base_url=os.environ["AITP_URL"].rstrip("/") + "/api/v1/", trust_env=False, timeout=30
        )
        if self.client.base_url.host not in {"localhost", "127.0.0.1", "::1"}:
            raise ValueError("Dedicated local environment required")
        self.client.cookies.set("aitp_session", os.environ["AITP_SESSION"])
        me = self.client.get("me").raise_for_status().json()
        self.root = f"projects/{me['project_id']}"
        self.target = os.environ["AITP_URL"].rstrip("/") + me["settings"]["public_target_base"]
        self.auth = {"Authorization": "Bearer " + os.environ["AITP_TOKEN"]}
        (self.work / "node_modules").symlink_to(DEMO / "node_modules", target_is_directory=True)
        shutil.copy2(DEMO / "playwright.config.ts", self.work)
        shutil.copytree(DEMO / "tests", self.work / "tests")
        for file in (ROOT / "ci_demo").glob("*.spec.ts"):
            shutil.copy2(file, self.work / "tests")

    def get(self, path):
        return self.client.get(path).raise_for_status().json()

    def faults(self, **flags):
        self.client.post(self.root + "/target/reset").raise_for_status()
        self.client.put(self.root + "/target/faults", json=flags).raise_for_status()

    def execute(self, name, env, sha="a" * 40, repair=False):
        from aitp_ci.cli import pack

        clean = {
            k: v
            for k, v in os.environ.items()
            if k in ("PATH", "HOME", "TMPDIR", "LANG", "PLAYWRIGHT_BROWSERS_PATH")
        }
        clean.update(AITP_TARGET_BASE=self.target, **env)
        path = self.work / "aitp-report.json"
        path.unlink(missing_ok=True)
        subprocess.run(
            ["./node_modules/.bin/playwright", "test", name],
            cwd=self.work,
            env=clean,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=180,
        )
        report = json.loads(path.read_text())
        if report.get("errors") or not report["suites"]:
            raise RuntimeError("Missing Playwright results")
        attachments = pack(report, self.work / "test-results")
        key = token_hex(10)
        meta = dict(
            repo=self.repo,
            branch="main",
            commit_sha=sha,
            external_run_id=key,
            environment=env.get("AITP_VARIANT", "default"),
        )
        files = {"report": ("report.json", json.dumps(report))}
        if attachments:
            files["artifacts"] = ("results.zip", attachments)
        result = (
            self.client.post(
                "ci/builds",
                headers={**self.auth, "Idempotency-Key": key},
                files=files,
                data={"meta": json.dumps(meta)},
            )
            .raise_for_status()
            .json()
        )
        if repair and result["summary"]["repairable"]:
            subprocess.run(
                [
                    "aitp-ci",
                    "repair",
                    "--no-pr",
                    "--build-id",
                    str(result["build_id"]),
                    "--max-layer",
                    "L2",
                ],
                cwd=self.work,
                env={
                    **clean,
                    **{
                        k: v
                        for k, v in os.environ.items()
                        if k.startswith("AITP_LLM_") or k in ("AITP_URL", "AITP_TOKEN")
                    },
                },
                timeout=1800,
            )
        return result, self.get(f"runs/{result['run_id']}/report")

    def close(self):
        self.client.close()
        self.temp.cleanup()
