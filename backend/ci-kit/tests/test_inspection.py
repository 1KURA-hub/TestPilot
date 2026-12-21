import json

import pytest
from aitp_ci import cli
from aitp_ci.inspection import github_payload, scan


def test_static_discovery_without_loading_checkout(tmp_path):
    api = tmp_path / "unit"
    ui = tmp_path / "web"
    workflow = tmp_path / ".github/workflows/quality.yml"
    workflow.parent.mkdir(parents=True)
    workflow.write_text(
        "jobs:\n  checks:\n    steps:\n      - working-directory: unit\n        run: secret-value\n"
    )
    api.mkdir()
    ui.mkdir()
    (api / "pytest.ini").write_text("[pytest]\ntestpaths = suites\naddopts=--alluredir out\n")
    (api / "conftest.py").write_text("raise RuntimeError('must never import')")
    (ui / "package.json").write_text('{"devDependencies":{"@playwright/test":"1"}}')
    (ui / "playwright.config.ts").write_text("""
        throw Error('no import')
        // testDir: 'secret-value'
        export default defineConfig({
            testDir: './specs',
            use: {baseURL: process.env.SECRET},
            reporter: [['json', { outputFile: 'results/ui.json' }]]
        })
    """)
    for folder in ("node_modules", ".env", "reports", "vendor", "customer-data"):
        ignored = tmp_path / folder
        ignored.mkdir()
        (ignored / "pytest.ini").write_text("[pytest]")
    data = scan(tmp_path)
    assert data.version == 1
    assert data.workflows == [".github/workflows/quality.yml"]
    assert "secret" not in data.model_dump_json().lower()
    assert [r.framework for r in data.roots] == ["pytest", "playwright"]
    assert data.roots[0].reports[0].path == "unit/out"
    assert data.roots[1].reports[0].path == "web/results/ui.json"
    assert data.roots[1].case_paths == ["web/specs"]
    assert len(scan(tmp_path, ["unit"]).roots) == 1


def test_manual_and_dynamic(tmp_path):
    (tmp_path / "playwright.config.ts").write_text(
        "export default defineConfig({testDir: getDirectory()})"
    )
    result = scan(tmp_path)
    assert result.roots[0].issues == ["dynamic_config"]
    override = {
        "root": ".",
        "workdir": ".",
        "framework": "playwright",
        "case_paths": ["scenarios"],
        "discovery": ["*.case.ts"],
        "reports": [{"format": "playwright-json", "path": "out.json"}],
    }
    config = tmp_path / "roots.json"
    config.write_text(json.dumps([override]))
    (item,) = scan(tmp_path, config="roots.json").roots
    assert item.source == "config" and item.case_paths == ["scenarios"]
    for bad in [{"command": "anything"}, {"workdir": "/"}, {"helper_paths": ["../bad"]}]:
        config.write_text(json.dumps([dict(override, **bad)]))
        with pytest.raises(ValueError):
            scan(tmp_path, config="roots.json")


def test_unknown_and_unsafe(tmp_path):
    (tmp_path / "package.json").write_text('{"dependencies":{"vitest":"1"}}')
    assert scan(tmp_path).issues == ["unsupported_framework"]
    for root in ("../", "/etc", "sub/..", "C:\\external", ".git", ".env"):
        with pytest.raises(ValueError):
            scan(tmp_path, [root])
    (tmp_path / "out").symlink_to(tmp_path.parent, target_is_directory=True)
    with pytest.raises(ValueError):
        scan(tmp_path, ["out"])
    (tmp_path / "pytest.ini").symlink_to(tmp_path.parent / "pytest.ini")
    assert scan(tmp_path).roots[0].issues == ["unsafe_path"]
    (tmp_path / "pytest.ini").unlink()
    for location in ("out/data", "../../outside", "/tmp"):
        (tmp_path / "pytest.ini").write_text(f"[pytest]\naddopts=--alluredir={location}")
        assert scan(tmp_path).roots[0].issues == ["unsafe_path"]


def test_upload_only_matching_trusted_checkout(tmp_path, monkeypatch):
    workflow = tmp_path / ".github/workflows/qa.yml"
    workflow.parent.mkdir(parents=True)
    workflow.write_text("jobs: {}")
    sha = "b" * 40
    env = {
        "REPOSITORY_ID": "72",
        "REPOSITORY": "org/demo",
        "WORKFLOW_REF": "org/demo/.github/workflows/qa.yml@refs/heads/main",
        "SHA": sha,
        "REF": "refs/heads/main",
        "WORKFLOW_SHA": sha,
        "EVENT_NAME": "push",
        "RUN_NUMBER": "3",
        "RUN_ATTEMPT": "1",
    }
    for key, value in env.items():
        monkeypatch.setenv("GITHUB_" + key, value)
    monkeypatch.setattr("subprocess.check_output", lambda *a, **kw: sha)
    calls = []
    monkeypatch.setattr(cli, "api", lambda *a, **kw: calls.append((a, kw)))
    monkeypatch.setattr(
        "sys.argv", ["aitp-ci", "inspect", "--checkout", str(tmp_path), "--upload", "8"]
    )
    assert cli.main() == 0
    assert calls[0][0] == ("POST", "repositories/8/inspect")
    assert calls[0][1]["json"]["github_id"] == "72"
    assert calls[0][1]["json"]["commit_sha"] == sha
    for key, value in [
        ("SHA", "a" * 40),
        ("EVENT_NAME", "pull_request_target"),
        ("WORKFLOW_REF", "another/demo/.github/workflows/qa.yml@refs/heads/main"),
    ]:
        with monkeypatch.context() as patch:
            patch.setenv("GITHUB_" + key, value)
            with pytest.raises(ValueError):
                github_payload(tmp_path, scan(tmp_path))
