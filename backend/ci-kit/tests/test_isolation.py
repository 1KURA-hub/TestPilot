import multiprocessing
import os

import pytest
from aitp_ci.isolation import Adapter, Isolation


def resources(root, events):
    def create(name):
        path = root / name
        path.mkdir()
        return path

    def remove(name):
        events.append(name)
        path = root / name
        if path.exists():
            path.rmdir()

    adapter = Adapter(create, remove, lambda name: (root / name).exists())
    return {"environment": adapter, "account": adapter, "item": adapter}


@pytest.mark.parametrize("failure", [None, AssertionError, KeyboardInterrupt])
def test_reverse_cleanup(tmp_path, failure):
    events = []
    run = Isolation(tmp_path / "private", resources(tmp_path, events))

    def exercise():
        with run:
            account = run.create("account")
            item = run.create("item")
            assert item.name != account.name and item.name.startswith(run.environment.name)
            if failure:
                raise failure()

    if failure:
        with pytest.raises(failure):
            exercise()
    else:
        exercise()
    assert [x.kind for x in run.cleanup] == ["item", "account", "environment"]
    assert all(x.removed and x.residue == "absent" for x in run.cleanup)
    assert not list(tmp_path.glob("aitp_*"))


def test_partial_provision(tmp_path):
    adapters = resources(tmp_path, [])
    item = adapters["item"]

    def partial(name):
        item.create(name)
        raise RuntimeError("setup")

    adapters["item"] = Adapter(partial, item.remove, item.exists)
    run = Isolation(tmp_path / "private", adapters)
    with pytest.raises(RuntimeError, match="setup"), run:
        run.create("item")
    assert len(run.cleanup) == 2 and not list(tmp_path.glob("aitp_*"))


@pytest.mark.parametrize("mode", ["remove", "probe", "residue"])
def test_cleanup_independent_of_test(tmp_path, mode):
    adapters = resources(tmp_path, [])
    item = adapters["item"]

    def error(name):
        raise OSError()

    adapters["item"] = Adapter(
        item.create,
        error if mode == "remove" else item.remove if mode == "probe" else lambda name: None,
        error if mode == "probe" else item.exists,
    )
    run = Isolation(tmp_path / "private", adapters)
    with pytest.raises(RuntimeError, match="cleanup"), run:
        assert run.create("item").is_dir()
    assert run.cleanup[0].residue == ("unknown" if mode == "probe" else "present")
    assert run.cleanup[-1].residue == "absent"


def crash(root):
    with Isolation(root / "private", resources(root, [])) as run:
        run.create("account")
        os._exit(17)


def test_external_recovery(tmp_path):
    proc = multiprocessing.get_context("spawn").Process(target=crash, args=(tmp_path,))
    proc.start()
    proc.join(15)
    assert proc.exitcode == 17 and len(list(tmp_path.glob("aitp_*"))) == 2
    run = Isolation(tmp_path / "private", resources(tmp_path, []))
    for _ in range(2):
        assert [x.residue for x in run.recover()] == ["absent", "absent"]
    assert not list(tmp_path.glob("aitp_*"))


def test_lease_metadata(tmp_path, monkeypatch):
    from aitp_ci import generation
    from aitp_ci.inspection import scan
    from aitp_protocol.generation import Report

    workflow = tmp_path / ".github/workflows/qa.yml"
    workflow.parent.mkdir(parents=True)
    workflow.write_text("jobs: {}")
    sha = "a" * 40
    for key, value in {
        "REPOSITORY_ID": "10",
        "REPOSITORY": "org/repo",
        "WORKFLOW_REF": "org/repo/.github/workflows/qa.yml@refs/heads/main",
        "SHA": sha,
        "REF": "refs/heads/main",
        "WORKFLOW_SHA": sha,
        "EVENT_NAME": "workflow_dispatch",
        "RUN_NUMBER": "12",
        "RUN_ATTEMPT": "1",
        "RUN_ID": "45",
    }.items():
        monkeypatch.setenv("GITHUB_" + key, value)
    monkeypatch.setattr("subprocess.check_output", lambda *a, **kw: sha)
    calls = []

    def send(method, path, json):
        assert method == "POST"
        calls.append((path, json))
        if path.endswith("/claim"):
            return {
                "task": {
                    "id": 7,
                    "repository_id": 9,
                    "request": {"commit_sha": sha},
                    "attempts": [{"number": 1}],
                },
                "lease": "c" * 64,
                "expires_at": "2026-01-01T00:00:00Z",
            }
        if path.endswith("/report"):
            return Report(**json).evidence.verdict()

    monkeypatch.setattr(generation, "api", send)
    lease = generation.RunnerLease(9, 7, 1, tmp_path, scan(tmp_path))
    lease.renew("cleanup")
    with Isolation(tmp_path / "state", resources(tmp_path, [])) as run:
        run.create("item")
    assert (
        lease.report(
            {
                "candidate_sha256": None,
                "artifact_sha256": None,
                "added_lines": 0,
                "collection": None,
                "project_exit_code": None,
                "targets": [],
                "regression": None,
                "counterexample": None,
                "interruption": "interrupted",
                "registered_count": run.registered_count,
                "cleanup": run.cleanup,
            }
        )
        == "failed"
    )
    assert [path for path, _ in calls] == [
        "repositories/9/generations/" + suffix for suffix in ("claim", "7/renew", "7/report")
    ]
    assert calls[-1][1]["lease"] == "c" * 64
    monkeypatch.setenv("GITHUB_EVENT_NAME", "pull_request")
    with pytest.raises(ValueError):
        generation.RunnerLease(9, 7, 1, tmp_path, scan(tmp_path))
    assert len(calls) == 3
