import io
import json
import zipfile
from types import SimpleNamespace

import pytest
from aitp_ci import cli
from aitp_ci.allure import collect


def test_collector(tmp_path):
    def write(name, obj):
        (tmp_path / name).write_text(json.dumps(obj))

    case = {
        "uuid": "one",
        "name": "example[dontshare]",
        "status": "failed",
        "start": 2,
        "stop": 6,
        "fullName": "tests.test_one#example",
        "parameters": [{"name": "key", "value": "'dontshare'"}],
        "statusDetails": {"message": "password=hidden"},
        "steps": [
            {
                "name": "request dontshare",
                "status": "failed",
                "steps": [{"name": "reply", "status": "broken"}],
            }
        ],
    }
    write("1-result.json", case)
    write("2-result.json", dict(case, uuid="two", start=8, status="passed"))
    write(
        "3-result.json",
        dict(
            case,
            uuid="three",
            parameters=[{"name": "key", "value": "other"}],
            name="example[other]",
            steps=[],
        ),
    )
    (tmp_path / "data.txt").write_text("reason: timeout\ntoken=hidden\ndontshare")
    (tmp_path / "link.txt").symlink_to(tmp_path / "data.txt")
    write(
        "4-container.json",
        {
            "children": ["one", "two"],
            "befores": [{"name": "setup", "status": "passed"}],
            "afters": [
                {
                    "name": "teardown",
                    "status": "broken",
                    "attachments": [
                        {"source": s, "type": "text/plain"}
                        for s in ("data.txt", "../escape.txt", "link.txt")
                    ],
                }
            ],
        },
    )
    (tmp_path / "report.html").write_text("not a report")
    report, archive = collect(tmp_path, 1)
    assert report.attempts[0].identity == report.attempts[2].identity != report.attempts[1].identity
    assert "dontshare" not in report.model_dump_json() and "hidden" not in report.model_dump_json()
    assert [s.depth for s in report.attempts[0].steps] == [0, 1]
    assert len(report.attempts[0].afters) == 1 and not report.attempts[1].afters
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        (name,) = z.namelist()
        assert report.attempts[0].afters[0].attachments == [name]
        assert (
            b"timeout" in z.read(name)
            and b"dontshare" not in z.read(name)
            and b"hidden" not in z.read(name)
        )
    assert collect(tmp_path, 1) == (report, archive)
    with pytest.raises(ValueError, match="stale"):
        collect(tmp_path, 3)


def test_directory_bound_to_job(tmp_path, monkeypatch):
    directory = tmp_path / "run"
    args = SimpleNamespace(
        results_dir=directory,
        group_id=7,
        job="api",
        matrix="{}",
        shard=1,
        exit_code=5,
        format="allure",
        execution_url=None,
        original_report_url=None,
    )
    cli.prepare(args)
    with pytest.raises(FileExistsError):
        cli.prepare(args)
    args.group_id = 8
    with pytest.raises(ValueError, match="Wrong results"):
        cli.grouped_report(args, {})
    args.group_id = 7

    def send(method, path, **kwargs):
        assert json.loads(kwargs["data"]["meta"])["exit_code"] == 5
        assert json.loads(kwargs["files"]["report"][1]) == {"attempts": []}
        return {
            "build_id": 1,
            "run_id": 1,
            "summary": {"repairable": 0},
            "gate": {"should_fail": True},
        }

    monkeypatch.setattr(cli, "api", send)
    assert cli.grouped_report(args, {}) == 5


def test_long_git_identifiers_remain_distinct_and_redacted(tmp_path):
    from aitp_protocol.builds import AllureReport, allure_name, scrub

    names = [
        "tests.test_auth#test_concurrent_register_same_username_has_one_success"
        + suffix
        for suffix in ["", "_again"]
    ]
    for i, name in enumerate(names):
        (tmp_path / f"{i}-result.json").write_text(
            json.dumps(
                {
                    "uuid": str(i),
                    "name": "case",
                    "fullName": name,
                    "status": "passed",
                    "start": i,
                    "stop": i + 1,
                }
            )
        )
    raw = collect(tmp_path, 0)[0].model_dump_json()
    assert all(name not in raw and scrub(name) != name for name in names)
    report = AllureReport.model_validate_json(raw)
    keys = [a.full_name for a in report.attempts]
    assert len(set(keys)) == 2
    assert keys == [allure_name(name.replace("#", ".")) for name in names]
    assert allure_name("tests.test_auth#test_login") == "tests.test_auth#test_login"
