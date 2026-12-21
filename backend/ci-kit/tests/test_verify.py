from pathlib import Path

import pytest
from aitp_ci.verify import ast, target_file
from aitp_protocol import Op

DEMO = Path(__file__).parents[1] / "examples/github-demo"


def test_ast(monkeypatch):
    monkeypatch.chdir(DEMO)
    file = "tests/checkout.spec.ts"
    source = target_file(file).read_text()
    first = next(i for i, l in enumerate(source.splitlines(), 1) if "#submit-order" in l)
    ref = ast(source, file, "确认下单", first)
    op = Op(
        op="replace_locator",
        file=file,
        line=first,
        fingerprint=ref["fingerprint"],
        strategy="button",
        value="确认下单",
        within=None,
    )
    result = ast(source, file, "确认下单", first, op)["updated"]
    assert result == source.replace(
        ref["old"], "page.getByRole('button',{name:\"确认下单\",exact:true})"
    )
    with pytest.raises(ValueError):
        ast(source, file, "确认下单", first + 1)
    with pytest.raises(ValueError):
        ast(source.replace("#submit-order", "#other"), file, "确认下单", first, op)
    with pytest.raises(ValueError):
        target_file("../config.ts")


def test_whole_file_requires_original_coverage(tmp_path, monkeypatch):
    from aitp_ci import verify
    from types import SimpleNamespace
    import json

    test_dir = tmp_path / "tests"
    test_dir.mkdir()
    file = test_dir / "a.spec.ts"
    file.write_text("original")
    expected = verify.sources(tmp_path)

    def spec(name):
        return dict(
            file=file.name,
            title=name,
            line=1,
            tests=[dict(projectName="chromium", results=[dict(status="passed")])],
        )

    original = {"suites": [{"specs": [spec("a"), spec("b")]}]}
    failure = dict(file=file.name)

    def result(*args, **kwargs):
        (tmp_path / "aitp-verify.json").write_text(json.dumps({"suites": [{"specs": [spec("a")]}]}))
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(verify.subprocess, "run", result)
    assert verify.verify(tmp_path, failure, True, expected=expected, original=original) == (0, None)

    def tamper(*args, **kwargs):
        file.write_text("changed")
        return result()

    monkeypatch.setattr(verify.subprocess, "run", tamper)
    with pytest.raises(ValueError, match="changed during"):
        verify.verify(tmp_path, failure, True, expected=expected, original=original)


def test_conflicting_remote_tree_never_publishes(tmp_path, monkeypatch):
    from aitp_ci import repair

    calls = []

    def git(*args, **kw):
        calls.append(args[0])
        return {
            "ls-remote": "abc refs/heads/aitp/repair/2",
            "write-tree": "tree",
            "rev-parse": "other",
        }.get(args[0], "")

    monkeypatch.setattr(repair, "git", git)

    def hash_object(cmd, **kwargs):
        assert cmd == ["git", "hash-object", "-w", "--stdin"]
        assert kwargs["input"] == b"verified"
        return b"blob"

    monkeypatch.setattr(repair.subprocess, "check_output", hash_object)
    with pytest.raises(ValueError, match="branch does not match"):
        repair.publish(2, {}, [({"file": "a.spec.ts"},)], {"tests/a.spec.ts": b"verified"})
    assert "push" not in calls


def test_retry_reuses_matching_pr(monkeypatch):
    from aitp_ci import repair

    monkeypatch.setenv("AITP_URL", "https://example.org")
    calls = []

    def git(*args, **kw):
        assert args[0] != "push"
        if args[0] == "rev-parse":
            return "tree" if args[1].endswith("{tree}") else "base"
        return {"ls-remote": "abc refs/heads/aitp/repair/2", "write-tree": "tree"}.get(args[0], "")

    def cli(cmd, **kwargs):
        if cmd[0] == "git":
            return b"blob"
        assert cmd[:3] == ["gh", "pr", "list"]
        return (
            '[{"url":"https://github.com/org/repo/pull/3","headRefOid":"abc","isCrossRepository":false}]'
        )

    monkeypatch.setattr(repair, "git", git)
    monkeypatch.setattr(repair.subprocess, "check_output", cli)
    monkeypatch.setattr(repair, "post_status", lambda *a, **k: calls.append((a, k)))
    monkeypatch.setattr(repair, "comment", lambda *a: None)
    ctx = dict(commit_sha="base", branch="main", pr_number=1, run_id=2, report_url="/r/3")
    repair.publish(
        2,
        ctx,
        [({"file": "a.spec.ts"}, 7, "L1", "diff", dict(prompt_tokens=1, completion_tokens=1), {})],
        {"tests/a.spec.ts": b"checked"},
    )
    assert calls == [((7, "pr_opened"), dict(pr_url="https://github.com/org/repo/pull/3"))]
