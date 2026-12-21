"""Local trusted Runner acceptance with simulated GitHub identity and a real AITP API."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path
from uuid import uuid4

import httpx
from aitp_ci.generation import RunnerLease
from aitp_ci.indexer import Index
from aitp_ci.validation import Sandbox, container, docker
from aitp_protocol.inspection import Description

BASE = Path(__file__).resolve().parent
PRIVATE = Path(os.environ["AITP_PRIVATE"]).resolve()
URL = "http://127.0.0.1:18455"
IMAGE = "aitp-api:latest"


def services(binary):
    def mysql(name):
        docker(
            "run",
            "-d",
            "--name",
            name,
            "--network=none",
            "--memory=640m",
            "--tmpfs",
            "/var/lib/mysql:rw,size=384m",
            "-e",
            "MYSQL_RANDOM_ROOT_PASSWORD=yes",
            "-e",
            "MYSQL_DATABASE=devflow",
            "-e",
            "MYSQL_USER=devflow",
            "-e",
            "MYSQL_PASSWORD=devflow",
            "mysql:8.0",
            "--innodb-buffer-pool-size=48M",
        ).check_returncode()
        for _ in range(45):
            if not docker(
                "exec", name, "mysqladmin", "ping", "-h127.0.0.1", "-udevflow", "-pdevflow"
            ).returncode:
                return name
            time.sleep(1)
        raise TimeoutError("MySQL startup")

    def provision(run):
        db = run.create("database")

        def app(name):
            docker(
                "run",
                "--name",
                name,
                "--network",
                "container:" + db,
                "--read-only",
                "--cap-drop=ALL",
                "--memory=192m",
                "--pids-limit=64",
                "--user",
                "65534:65534",
                "-d",
                "-v",
                f"{binary}:/server:ro",
                "-e",
                "APP_ENV=test",
                "-e",
                "AUTO_MIGRATE=true",
                "-e",
                "MYSQL_DSN=devflow:devflow@tcp(127.0.0.1:3306)/devflow?parseTime=True",
                "--entrypoint",
                "/server",
                IMAGE,
            ).check_returncode()

        run.adapters["server"] = container(app)
        run.create("server")
        run.environment = db

    return {"database": container(mysql)}, provision


def exercise(c, project, checkout, profile):
    a = profile == "devflow"
    desc = Description.model_validate_json((BASE / "inspections" / (profile + ".json")).read_text())
    config = desc.roots[0].model_copy(update={"cleanup": "disposable"})
    workflow = desc.workflows[-1]
    sha = subprocess.check_output(["git", "-C", checkout, "rev-parse", "HEAD"], text=True).strip()
    if subprocess.check_output(["git", "-C", checkout, "status", "--porcelain", "--", config.root]):
        raise RuntimeError("Checkout is not clean")
    branch = "main"
    full = "local/" + profile
    github_id = "71" if a else "72"
    for k, v in dict(
        REPOSITORY=full,
        REPOSITORY_ID=github_id,
        REF="refs/heads/main",
        SHA=sha,
        WORKFLOW_REF=full + "/" + workflow + "@refs/heads/main",
        WORKFLOW_SHA=sha,
        EVENT_NAME="workflow_dispatch",
        RUN_NUMBER="1",
        RUN_ATTEMPT="1",
        RUN_ID="1001",
    ).items():
        os.environ["GITHUB_" + k] = v

    def post(path, body, token=None):
        res = c.post(path, json=body, headers={"Authorization": "Bearer " + token} if token else {})
        if res.is_error:
            print(path, res.status_code, res.text[:300])
        return res.raise_for_status().json()

    rid = post(
        project + "/repositories",
        dict(
            github_id=github_id,
            full_name=full,
            default_branch=branch,
            workflow=workflow,
            roots=[config.model_dump(exclude={"source", "issues"})],
        ),
    )["id"]
    repo = f"repositories/{rid}"

    def token(scope):
        return post(
            project + "/tokens", dict(name=scope, repository_id=rid, scopes=["ci:" + scope])
        )["token"]

    sync = token("sync")
    symbols = Index(checkout, config).build()
    byname = {s.name: s for s in symbols}
    for part in range((len(symbols) + 79) // 80):
        snap = post(
            "ci/" + repo + "/snapshots",
            dict(
                version=1,
                github_id=github_id,
                workflow=workflow,
                branch=branch,
                commit_sha=sha,
                run_number=1,
                attempt=1,
                root=config.root,
                framework="pytest",
                total=(len(symbols) + 79) // 80,
                part=part,
                items=[x.model_dump() for x in symbols[part * 80 : part * 80 + 80]],
            ),
            sync,
        )["id"]

    def sid(name):
        return f"{snap}-{byname[name].key}"

    expected = 401 if a else 404
    client = "PostClient" if a else "Inventory"
    operation = "发帖" if a else "查询"
    reg = "test_create_post_without_auth_unauthorized" if a else "test_available_units"
    post(
        repo + "/knowledge/notes",
        dict(
            sid=sid(reg),
            content="操作=发帖；条件=匿名；输入=普通；预期=401"
            if a
            else "操作=查询；条件=匿名；输入=现有；预期=200",
        ),
    )
    native = dict(
        fixture=sid("anonymous_client"),
        client=sid(client),
        method=sid(client + (".create" if a else ".lookup")),
        receiver="wrapper" if a else "fixture",
        arguments={"title": "", "content": "empty title"} if a else {"material": "copper"},
        regression=sid(reg),
        expected_status=expected,
    )
    design = dict(
        goal=operation,
        operation=operation,
        condition="匿名",
        partition="空标题" if a else "不存在的铜库存",
        preconditions=[],
        expectations=[dict(expected=str(expected), source="request")],
        symbol_ids=[native[k] for k in ("fixture", "client", "method")],
        cleanup="销毁隔离环境",
        gaps=[],
    )
    scenario = post(
        repo + "/scenarios",
        dict(
            root=config.root,
            framework="pytest",
            target_path=config.case_paths[0] + ("/test_reviewed.py" if a else "/check_reviewed.py"),
            kind="api",
            commit_sha=sha,
            requirement="匿名" + operation + design["partition"] + "返回" + str(expected),
            design=design,
        ),
    )
    if scenario["current"]["evidence"]["blockers"]:
        raise ValueError(scenario["current"]["evidence"]["blockers"])
    path = "scenarios/" + str(scenario["id"])
    post(path + "/review", dict(version=1, action="confirm", native=native))
    task = post(path + "/generations", dict(version=2))
    os.environ["AITP_TOKEN"] = token("generate")
    lease = RunnerLease(rid, task["id"], 1, checkout, desc)
    private = PRIVATE / (profile + "-" + uuid4().hex)
    adapters, provision = services(PRIVATE / "devflow") if a else ({}, None)
    result = Sandbox(IMAGE, PRIVATE / "vendor").validate(
        lease, checkout, config, private, adapters, provision
    )
    attempt = result["attempts"][-1]
    print(
        profile,
        sha,
        private.name,
        attempt["status"],
        {k: v for k, v in attempt["evidence"].items() if k != "cleanup"},
        flush=True,
    )
    assert attempt["status"] == "verified"
    assert c.get("generations/" + str(task["id"])).raise_for_status().json() == result


def main():
    os.environ["AITP_URL"] = URL
    os.environ.pop("AITP_LLM_API_KEY", None)
    with subprocess.Popen(
        [
            "docker",
            "exec",
            "-i",
            "aitp-v45-acceptance",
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
                        Path(os.environ["DEVFLOW_CHECKOUT"])
                        if name == "devflow"
                        else PRIVATE / "sample",
                        name,
                    )
        finally:
            account.communicate("\n")


if __name__ == "__main__":
    main()
