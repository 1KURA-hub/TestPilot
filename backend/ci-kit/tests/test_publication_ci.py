import base64
import json
import zipfile
from hashlib import sha256

import httpx
import pytest
from aitp_ci import publication
from aitp_protocol.generation import Evidence
from aitp_protocol.publication import Publication, PublicationSource
from aitp_protocol.snapshot import digest


def fingerprint(value):
    return digest(json.dumps(value, sort_keys=True))


def bundle(tmp_path, entry="test_case.py"):
    passed = {
        "exit_code": 0,
        "collected": 1,
        "passed": 1,
        "skipped": 0,
        "retries": 0,
        "failure": None,
    }
    proof = Evidence(
        diff={
            "fixture": "client",
            "method": "lookup",
            "parameters": [],
            "expected_status": 404,
            "selection": "reviewed",
        },
        candidate_sha256=digest("opaque"),
        artifact_sha256=None,
        added_lines=1,
        collection=dict(passed, passed=0),
        project_exit_code=0,
        targets=[passed] * 3,
        regression=passed,
        counterexample=dict(passed, exit_code=1, passed=0, failure="assertion"),
        interruption=None,
        registered_count=1,
        cleanup=[
            {
                "kind": "environment",
                "removed": True,
                "resource_hash": digest("resource"),
                "residue": "absent",
            }
        ],
    )
    path = tmp_path / "candidate.zip"
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr(entry, "opaque")
        archive.writestr("evidence.json", proof.model_dump_json())
    proof.artifact_sha256 = sha256(path.read_bytes()).hexdigest()
    review = {"native": {"hashes": {"sid": "a" * 64}}, "blockers": []}
    p = Publication(
        project_id=1,
        repository_id=2,
        github_id="17",
        repo="org/repo",
        workflow=".github/workflows/qa.yml",
        branch="main",
        generation_id=3,
        scenario_id=4,
        version=2,
        attempt=1,
        baseline="a" * 40,
        candidate_sha256=proof.candidate_sha256,
        artifact_sha256=proof.artifact_sha256,
        approval_digest=fingerprint(review),
        evidence_digest=fingerprint(proof.model_dump()),
        head_branch="aitp/2-3",
        root="tests",
        workdir="tests",
        path="tests/test_case.py",
        name="test_reviewed_status",
    )
    task = {
        "publication": p.model_dump(),
        "id": 3,
        "repository_id": 2,
        "scenario_id": 4,
        "stale": False,
        "approval": {"status": "confirmed", "version": 2, "evidence": review},
        "attempts": [
            {
                "number": 1,
                "status": "verified",
                "report_url": "https://github.com/org/repo/actions/runs/7",
                "evidence": proof.model_dump(),
            }
        ],
        "request": {
            "target_path": p.path,
            "root": p.root,
            "framework": "pytest",
            "commit_sha": p.baseline,
            "kind": "api",
        },
    }
    return p, task, path


def test_no_pr(tmp_path, monkeypatch, capsys):
    p, task, path = bundle(tmp_path)
    workflow = tmp_path / p.workflow
    workflow.parent.mkdir(parents=True)
    workflow.write_text("jobs: {}")
    (tmp_path / "tests").mkdir()
    for key, value in {
        "REPOSITORY_ID": p.github_id,
        "REPOSITORY": p.repo,
        "WORKFLOW_REF": f"{p.repo}/{p.workflow}@refs/heads/main",
        "SHA": p.baseline,
        "REF": "refs/heads/main",
        "WORKFLOW_SHA": p.baseline,
        "EVENT_NAME": "workflow_dispatch",
        "RUN_NUMBER": "12",
        "RUN_ATTEMPT": "1",
        "RUN_ID": "45",
    }.items():
        monkeypatch.setenv("GITHUB_" + key, value)
    monkeypatch.setenv("AITP_PROJECT_ID", "1")
    monkeypatch.setattr("subprocess.check_output", lambda *args, **kw: p.baseline)
    monkeypatch.setattr(
        "sys.argv",
        ["publisher", "2", "3", "--checkout", str(tmp_path), "--no-pr", str(path)],
    )

    def claim(method, route, json):
        assert route == "repositories/2/generations/3/publication/claim"
        return task

    monkeypatch.setattr(publication, "api", claim)
    publication.main()
    assert p.candidate_sha256 in capsys.readouterr().out
    task["approval"]["version"] = 3
    with pytest.raises(ValueError, match="Stale approval"):
        publication.main()
    task["approval"]["version"] = 2
    path.write_bytes(b"modified")
    with pytest.raises(ValueError, match="Artifact changed"):
        publication.main()


def test_outside_archive(tmp_path):
    _, task, path = bundle(tmp_path, "../test_case.py")
    with pytest.raises(ValueError, match="Unexpected artifact"):
        publication.verified(task, path)


def test_recovery(tmp_path):
    p, task, path = bundle(tmp_path)
    content = publication.verified(task, path)
    source = PublicationSource(
        github_id=p.github_id,
        workflow=p.workflow,
        branch=p.branch,
        event="workflow_dispatch",
        run_id=9,
        run_number=3,
        attempt=1,
        action="publish",
        commit_sha=p.baseline,
    )
    head = "b" * 40
    repo = {"id": 17}
    pr = {
        "head": {"repo": repo, "ref": p.head_branch, "sha": head},
        "base": {"repo": repo, "ref": p.branch},
        "state": "open",
        "draft": True,
        "merged": False,
        "number": 19,
    }
    opened = []
    blob = {"content": base64.b64encode(content).decode()}

    def handle(request):
        route = request.url.path.removeprefix("/repos/org/repo")
        if request.method == "POST":
            assert route == "/pulls" and json.loads(request.content)["draft"]
            opened.append(pr)
            raise httpx.ReadTimeout("PR created, response lost")
        values = {
            "/pulls": opened,
            "/pulls/19": pr,
            "/pulls/19/reviews": [],
            "/git/ref/heads/" + p.head_branch: {"object": {"sha": head}},
            "/git/ref/heads/main": {"object": {"sha": p.baseline}},
            "/commits/" + head: {
                "parents": [{"sha": p.baseline}],
                "files": [{"filename": p.path, "status": "added", "sha": "blob"}],
                "commit": {"tree": {"sha": "tree"}},
            },
            "/git/trees/tree": {
                "truncated": False,
                "tree": [{"path": p.path, "mode": "100644", "sha": "blob", "size": 6}],
            },
            "/git/blobs/blob": blob,
            "/contents/" + p.path: dict(blob, type="file", encoding="base64"),
            "/compare/" + "c" * 40 + "..." + "d" * 40: {"status": "ahead"},
        }
        return httpx.Response(200, json=values[route])

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        gh = publication.Github(client, p)
        with pytest.raises(httpx.ReadTimeout):
            gh.pull(task, content)
        first = gh.observe(source, gh.pull(task, content))
        assert first.state == "draft" and first.number == 19 and len(opened) == 1
        p.events.append(first)
        pr.update(merged=True, merge_commit_sha="c" * 40, state="closed")
        observed = source.model_copy(
            update={"event": "push", "action": "observe", "commit_sha": "d" * 40}
        )
        merged = gh.observe(observed, gh.pull(task), 4)
        assert merged.ancestry == "ahead" and merged.merge_sha == "c" * 40
        blob.update(content="YQ==")
        assert gh.observe(observed, gh.pull(task)).state == "changed"
        p.events.clear()
        with pytest.raises(ValueError, match="Remote differs"):
            gh.observe(source, gh.pull(task, content))
