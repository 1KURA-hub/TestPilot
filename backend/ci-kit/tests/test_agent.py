import time
from types import SimpleNamespace

import pytest
from aitp_ci import cli
from aitp_ci.agent import tool
from aitp_ci.llm_gateway import Gateway, clean


def test_denied_tools_and_budget():
    for action in ("browser_evaluate", "browser_run_code", "browser_file_upload", "hover"):
        with pytest.raises(ValueError):
            tool(action, "input")
    assert tool("snapshot")[0] == "browser_snapshot"
    assert tool("hover", "e32")[1]["target"] == "e32"
    gate = Gateway()
    gate.trace = ["snapshot"] * 20
    with pytest.raises(TimeoutError):
        gate.budget()
    gate.trace = []
    gate.completion = 80000
    with pytest.raises(TimeoutError):
        gate.budget()
    gate.completion = 0
    gate.start = time.monotonic() - 500
    with pytest.raises(TimeoutError):
        gate.budget()
    for secret in ("aitp_sentinel", "Bearer sentinel", "password=sentinel"):
        assert "sentinel" not in clean(secret)


def test_no_silent_pass_on_disconnect(monkeypatch, tmp_path):
    path = tmp_path / "report"
    path.write_text('{"suites":[{"specs":[{"tests":[{"results":[{"status":"failed"}]}]}]}]}')
    args = SimpleNamespace(meta_from_github=False, report=path, results_dir=tmp_path, exit_code=1)
    monkeypatch.setenv("AITP_META", '{"repo":"a/b","external_run_id":"42"}')

    def down(*args, **kwargs):
        raise cli.httpx.ConnectError("unreachable")

    monkeypatch.setattr(cli, "api", down)
    assert cli.report(args) == 1


def test_invalid_choice_is_not_an_op():
    from aitp_protocol import Op

    with pytest.raises(ValueError):
        Op(
            op="replace_locator",
            file="tests/../target.spec.ts",
            line=2,
            fingerprint="0" * 64,
            strategy="button",
            value="place order",
            within=None,
        )
