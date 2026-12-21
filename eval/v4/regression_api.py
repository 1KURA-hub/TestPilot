"""Local development API only. Simulated GitHub source, real snapshots and browser reports."""

import json
import subprocess
import time
from contextlib import contextmanager

import httpx
from app.services.impact import Impact


@contextmanager
def local():
    compose = ["docker", "compose", "-f", "docker-compose.dev.yml"]
    container = subprocess.check_output(
        [
            *compose,
            "run",
            "--rm",
            "-d",
            "--no-deps",
            "-p",
            "127.0.0.1::8000",
            "-e",
            "LLM_API_KEY=",
            "api",
            "uvicorn",
            "app.main:app",
            "--host",
            "0.0.0.0",
            "--port",
            "8000",
        ],
        text=True,
    ).strip()
    try:
        address = subprocess.check_output(
            ["docker", "port", container, "8000/tcp"], text=True
        ).strip()
        if not address.startswith("127.0.0.1:"):
            raise RuntimeError("Expected local API")
        for _ in range(50):
            try:
                with httpx.Client(trust_env=False, timeout=1) as probe:
                    if probe.get(f"http://{address}/api/v1/system/health").is_success:
                        break
            except httpx.TransportError:
                pass
            time.sleep(0.3)
        else:
            raise RuntimeError("Local API not ready")
        with subprocess.Popen(
            [
                "docker",
                "exec",
                "-i",
                container,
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
                with httpx.Client(
                    base_url=f"http://{address}/api/v1/",
                    trust_env=False,
                    timeout=30,
                    transport=httpx.HTTPTransport(retries=6),
                ) as c:
                    c.post(
                        "auth/login", json=json.loads(account.stdout.readline())
                    ).raise_for_status()
                    yield c
            finally:
                account.communicate("\n")
    finally:
        subprocess.run(["docker", "stop", container], check=True, stdout=subprocess.DEVNULL)


def exercise(c, config, base, old, head, items, diff, tmp, run):
    def post(path, body, auth=None):
        return c.post(path, json=body, headers=auth).raise_for_status().json()

    project = post("projects", {"name": "Shared component acceptance"})["project_id"]
    root = f"projects/{project}"
    repo = "local/stock"
    workflow = ".github/workflows/inventory.yml"
    rid = post(
        root + "/repositories",
        dict(
            full_name=repo,
            github_id="72",
            workflow=workflow,
            default_branch="main",
            roots=[config.model_dump()],
        ),
    )["id"]
    url = f"repositories/{rid}"

    def token(scope, **kw):
        value = post(root + "/tokens", dict(name=scope, scopes=[scope], **kw))
        return {"Authorization": "Bearer " + value["token"]}

    sync = token("ci:sync", repository_id=rid)
    report = token("ci:report")
    for n, (sha, graph) in enumerate([(base, old), (head, items)], 1):
        source = dict(
            github_id="72",
            branch="main",
            workflow=workflow,
            run_number=n,
            attempt=1,
            commit_sha=sha,
        )
        post(
            "ci/" + url + "/snapshots",
            dict(
                source,
                version=1,
                root=config.root,
                framework=config.framework,
                items=[x.model_dump() for x in graph],
                part=0,
                total=1,
                changes=diff.model_dump() if n == 2 else None,
            ),
            sync,
        )
    job = dict(job="stock", format="playwright-json")
    c.put(url + "/build-config", json=dict(jobs=[dict(job, root=config.root)])).raise_for_status()
    q = dict(root=config.root, commit_sha=head, baseline=base)
    impact = Impact.model_validate(c.get(url + "/impact", params=q).raise_for_status().json())
    task = post(url + "/regressions", q)
    path = f"ci/{url}/regressions/{task['id']}"
    runner = dict(source, event="workflow_dispatch", run_id=202)
    claim = post(path + "/claim", runner, sync)
    if claim["selection"] != impact.model_dump():
        raise RuntimeError("Selection changed")
    meta = dict(branch="main", repo=repo, commit_sha=head, external_run_id="202", attempt=1)
    gid = post("ci/build-groups", dict(meta, repository_id=rid), report)["id"]
    after = run(impact)
    build = (
        c.post(
            "ci/builds",
            headers={**report, "Idempotency-Key": "stock-202"},
            data=dict(
                meta=json.dumps(dict(meta, **job, group_id=gid, exit_code=after["exit_code"]))
            ),
            files={"report": ("report.json", (tmp / "after.json").read_bytes())},
        )
        .raise_for_status()
        .json()
    )
    post(f"ci/build-groups/{gid}/finalize", {}, report)
    result = post(path + "/report", dict(runner, lease=claim["lease"], group_id=gid), sync)
    detail = c.get(f"runs/{build['run_id']}/report").raise_for_status().json()
    (failed,) = [r for r in detail["results"] if r["status"] == "failed"]
    if (
        result["status"] != "failed"
        or failed["triage"]["category"] != "code_bug"
        or failed["triage"]["repairable"]
    ):
        raise RuntimeError(("Expected original bug to block", result, failed["triage"]))
    after.update(
        task_id=task["id"],
        group_id=gid,
        run_id=build["run_id"],
        triage=failed["triage"],
        status=result["status"],
    )
    return impact, after
