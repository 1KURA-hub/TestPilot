"""Local trusted Runner acceptance with simulated GitHub identity and a real AITP API."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from uuid import uuid4

import httpx
from aitp_ci.generation import RunnerLease
from aitp_ci.indexer import Index
from aitp_ci.playwright_native import PlaywrightSandbox, private_file
from aitp_protocol.inspection import Description

BASE = Path(__file__).resolve().parent
PRIVATE = Path(os.environ["AITP_PRIVATE"]).resolve()
URL = "http://127.0.0.1:18456"
IMAGE = "aitp-worker:latest"


def exercise(c, project, checkout, profile):
    a = profile in {"flow", "residue"}
    shutil.copytree(BASE / "ui" / ("flow" if a else "stock"), checkout)
    # Build fault fixtures before committing the sampled repository.
    faults = {
        "dynamic": (
            "portal/lib/harness.ts",
            "use(new Inventory(page))",
            "use(page.isClosed() ? new Inventory(page) : new Inventory(page))",
        ),
        "startup": (
            "portal/playwright.config.ts",
            "testDir:",
            "webServer:{command:'node missing.cjs',port:3999,timeout:3000}, testDir:",
        ),
        "residue": ("server.cjs", "posts.delete(key)", "res.statusCode=503"),
        "regression": ("portal/specimens/basic.check.ts", "available(3)", "available(4)"),
    }
    if profile in faults:
        file, old, new = faults[profile]
        fixture = checkout / file
        assert old in fixture.read_text()
        fixture.write_text(fixture.read_text().replace(old, new))

    def git(*args):
        return subprocess.check_output(["git", "-C", checkout, *args])

    git("init", "-q")
    git("add", ".")
    git(
        "-c",
        "user.name=Acceptance",
        "-c",
        "user.email=local@example.org",
        "commit",
        "-qm",
        "Sample",
    )
    root = "tests/ui" if a else "portal"
    cases = root + ("/cases" if a else "/specimens")
    workflow = ".github/workflows/qa.yml"
    desc = Description(
        version=1,
        workflows=[workflow],
        roots=[
            {
                "root": root,
                "framework": "playwright",
                "workdir": root,
                "case_paths": [cases],
                "helper_paths": [root + ("/support" if a else "/lib")],
                "discovery": ["*.spec.ts" if a else "*.check.ts"],
                "cleanup": "disposable" if a else "read_only",
                "reports": [{"format": "playwright-json", "path": root + "/result.json"}],
            }
        ],
    )
    config = desc.roots[0]
    sha = subprocess.check_output(["git", "-C", checkout, "rev-parse", "HEAD"], text=True).strip()
    if subprocess.check_output(["git", "-C", checkout, "status", "--porcelain", "--", config.root]):
        raise RuntimeError("Checkout is not clean")
    branch = "main"
    full = "local/" + profile
    github_id = "71" if a else "72"
    for k, v in {
        "REPOSITORY": full,
        "REPOSITORY_ID": github_id,
        "REF": "refs/heads/main",
        "SHA": sha,
        "WORKFLOW_REF": full + "/" + workflow + "@refs/heads/main",
        "WORKFLOW_SHA": sha,
        "EVENT_NAME": "workflow_dispatch",
        "RUN_NUMBER": "1",
        "RUN_ATTEMPT": "1",
        "RUN_ID": "1001",
    }.items():
        os.environ["GITHUB_" + k] = v

    def post(path, body, token=None):
        res = c.post(path, json=body, headers={"Authorization": "Bearer " + token} if token else {})
        if res.is_error:
            print(path, res.status_code, res.text[:300])
        return res.raise_for_status().json()

    rid = post(
        project + "/repositories",
        {
            "github_id": github_id,
            "full_name": full,
            "default_branch": branch,
            "workflow": workflow,
            "roots": [config.model_dump(exclude={"source", "issues"})],
        },
    )["id"]
    repo = f"repositories/{rid}"

    def token(scope):
        return post(
            project + "/tokens", {"name": scope, "repository_id": rid, "scopes": ["ci:" + scope]}
        )["token"]

    sync = token("sync")
    symbols = Index(checkout, config).build()
    byname = {s.name: s for s in symbols}
    for part in range((len(symbols) + 79) // 80):
        snap = post(
            "ci/" + repo + "/snapshots",
            {
                "version": 1,
                "github_id": github_id,
                "workflow": workflow,
                "branch": branch,
                "commit_sha": sha,
                "run_number": 1,
                "attempt": 1,
                "root": config.root,
                "framework": "playwright",
                "total": (len(symbols) + 79) // 80,
                "part": part,
                "items": [x.model_dump() for x in symbols[part * 80 : part * 80 + 80]],
            },
            sync,
        )["id"]

    def sid(name):
        return f"{snap}-{byname[name].key}"

    expected = "draft" if a else "7"
    operation = "发帖" if a else "查询"
    reg = "existing post" if a else "existing stock"
    post(
        repo + "/knowledge/notes",
        {"sid": sid(reg), "content": "操作=" + operation + "；条件=匿名；输入=普通；预期=已有"},
    )
    native = {
        "framework": "playwright",
        "entry": sid("test" if a else "stockTest"),
        "fixture": sid("actor" if a else "catalog"),
        "page": sid("FeedPage" if a else "InventoryPage"),
        "method": sid("ComposerModal.publish" if a else "InventoryPage.available"),
        "arguments": ["draft" if a else 7],
        "regression": sid(reg),
        "expected": expected,
    }
    if a:
        native.update(
            component=sid("ComposerModal"),
            field=sid("FeedPage.composer"),
            data_fixture=sid("data"),
            track=sid("Records.trackPost"),
        )
    design = {
        "goal": operation,
        "operation": operation,
        "condition": "匿名",
        "partition": "草稿" if a else "七件库存",
        "preconditions": [],
        "expectations": [{"expected": str(expected), "source": "request"}],
        "symbol_ids": [
            v
            for k, v in native.items()
            if k not in ("framework", "expected", "arguments", "regression")
        ],
        "cleanup": "销毁隔离环境",
        "gaps": [],
    }
    scenario = post(
        repo + "/scenarios",
        {
            "root": config.root,
            "framework": "playwright",
            "target_path": config.case_paths[0]
            + ("/reviewed.spec.ts" if a else "/reviewed.check.ts"),
            "kind": "requirement",
            "commit_sha": sha,
            "requirement": "匿名" + operation + design["partition"] + "返回" + str(expected),
            "design": design,
        },
    )
    if scenario["current"]["evidence"]["blockers"]:
        raise ValueError(scenario["current"]["evidence"]["blockers"])
    path = "scenarios/" + str(scenario["id"])
    post(path + "/review", {"version": 1, "action": "confirm", "native": native})
    task = post(path + "/generations", {"version": 2})
    os.environ["AITP_TOKEN"] = token("generate")
    lease = RunnerLease(rid, task["id"], 1, checkout, desc)
    private = PRIVATE / (profile + "-" + uuid4().hex)

    def residue(out):
        posts = json.loads(private_file(out, out / "posts.json", 4096))
        return "absent" if posts == [] else "present"

    result = PlaywrightSandbox(
        IMAGE,
        Path(os.environ["AITP_NODE_MODULES"]),
        "/usr/local/lib/python3.10/dist-packages/playwright/driver/node",
        residue if a else None,
    ).validate(lease, checkout, config, private)
    assert not git("status", "--porcelain")
    attempt = result["attempts"][-1]
    print(
        profile,
        sha,
        private.name,
        attempt["status"],
        {k: v for k, v in attempt["evidence"].items() if k != "cleanup"},
        flush=True,
    )
    ev = attempt["evidence"]
    if profile == "dynamic":
        assert attempt["status"] == "blocked" and ev["ui_blocker"] == "binding"
    elif profile == "startup":
        assert attempt["status"] == "failed" and ev["ui"][-1]["failure_step"] == "preview"
    elif profile == "residue":
        assert attempt["status"] == "cleanup_blocked" and ev["ui"][-1]["residue"] == "present"
    elif profile == "regression":
        assert attempt["status"] != "verified" and ev["regression"]["exit_code"] == 1
    else:
        assert attempt["status"] == "verified"
        assert (private / (ev["ui"][-1]["screenshot_sha256"] + ".png")).is_file()
        assert len({x["resource_hash"] for x in ev["cleanup"] if x["kind"] == "probe"}) == 8
    assert c.get("generations/" + str(task["id"])).raise_for_status().json() == result


def main():
    os.environ["AITP_URL"] = URL
    os.environ.pop("AITP_LLM_API_KEY", None)
    with subprocess.Popen(
        [
            "docker",
            "exec",
            "-i",
            "aitp-v46-acceptance",
            "env",
            "PYTHONPATH=/srv",
            "python",
            "tests/native_account.py",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as account:
        try:
            with httpx.Client(base_url=URL + "/api/v1/", trust_env=False, timeout=30) as c:
                c.post("auth/login", json=json.loads(account.stdout.readline())).raise_for_status()
                for name in sys.argv[1:]:
                    project = (
                        c.post("projects", json={"name": name})
                        .raise_for_status()
                        .json()["project_id"]
                    )
                    exercise(
                        c,
                        "projects/" + str(project),
                        PRIVATE / (name + "-" + uuid4().hex),
                        name,
                    )
        finally:
            account.communicate("\n")


if __name__ == "__main__":
    main()
