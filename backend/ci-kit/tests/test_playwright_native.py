"""Synthetic reporter failures, distinct from eval/v4/ui_acceptance.py."""

from pathlib import Path

import pytest
from aitp_ci.indexer import Index
from aitp_ci.playwright_native import bindings, private_file, result
from aitp_protocol.inspection import RootConfig


def report():
    test = {"expectedStatus": "passed", "results": [{"retry": 0, "status": "passed"}]}
    spec = {"file": "old.spec.ts", "title": "related", "tests": [test]}
    return {"config": {"rootDir": "/work/cases"}, "suites": [{"specs": [spec]}]}


def check(data, code=0, phase="regression"):
    return result(data, code, phase, "cases/old.spec.ts", "related")


def test_preview_failed():
    outcome, step = check({"errors": [{"message": "webServer exited"}]}, 1)
    assert step == "preview" and outcome.failure == "runner"


@pytest.mark.parametrize(
    "fault", ["duplicate", "skip", "retry", "partial", "wrong_file", "wrong_title", "no_execution"]
)
def test_regression(fault):
    data = report()
    assert check(data)[0].passed_all(1)
    specs = data["suites"][0]["specs"]
    spec = specs[0]
    runs = spec["tests"][0]["results"]
    if fault == "duplicate":
        specs.append(spec)
    elif fault == "skip":
        runs[0]["status"] = "skipped"
    elif fault == "retry":
        runs[0]["retry"] = 1
    elif fault == "partial":
        data["errors"] = [{"message": "worker exited"}]
    elif fault == "wrong_file":
        spec["file"] = "other.spec.ts"
    elif fault == "wrong_title":
        spec["title"] = "unrelated"
    else:
        runs.clear()
    assert not check(data)[0].passed_all(1)


def test_counterexample_rejects_unrelated_failure():
    data = report()
    run = data["suites"][0]["specs"][0]["tests"][0]["results"][0]
    run.update(
        status="failed",
        errors=[{"message": "AITP reviewed outcome", "location": {"file": "/work/support.ts"}}],
    )
    assert check(data, 1, "counterexample")[0].failure != "assertion"


def test_private_artifact_symlink(tmp_path):
    (tmp_path / "private").write_text("hidden")
    output = tmp_path / "output"
    output.mkdir()
    (output / "image.png").symlink_to(tmp_path / "private")
    with pytest.raises(ValueError):
        private_file(output, output / "image.png", 100)


def test_actual_alias_graph_and_duplicate_title(tmp_path):
    import shutil

    root = Path(__file__).resolve().parents[3] / "eval/v4/ui/stock"
    shutil.copytree(root, tmp_path, dirs_exist_ok=True)
    cfg = RootConfig(
        root="portal",
        framework="playwright",
        workdir="portal",
        case_paths=["portal/specimens"],
        helper_paths=["portal/lib"],
        discovery=["*.check.ts"],
        cleanup="read_only",
    )
    symbols = Index(tmp_path, cfg).build()
    ids = {s.name: "1-" + s.key for s in symbols}
    assert not any(s.unresolved for s in symbols)
    assert (
        next(s for s in symbols if s.name == "InventoryPage").key
        in next(s for s in symbols if s.name == "catalog").dependencies
    )
    intent = {
        "framework": "playwright",
        "entry": ids["stockTest"],
        "fixture": ids["catalog"],
        "page": ids["InventoryPage"],
        "method": ids["InventoryPage.available"],
        "arguments": [7],
        "expected": "7",
        "regression": ids["existing stock"],
    }
    native = {"intent": intent, "hashes": {ids[s.name]: s.content_hash for s in symbols}}
    design = {"symbol_ids": list(ids.values()), "expectations": [{"expected": "7"}]}
    task = {
        "snapshot_id": 1,
        "scenario_id": 2,
        "stale": False,
        "attempts": [{"status": "generating"}],
        "approval": {
            "version": 2,
            "status": "confirmed",
            "action": "confirm",
            "evidence": {"native": native, "design": design, "blockers": []},
        },
        "request": {
            "framework": "playwright",
            "root": "portal",
            "target_path": "portal/specimens/new.check.ts",
        },
    }
    assert bindings(task, tmp_path, cfg)["title"] == "aitp scenario 2 version 2"
    folder = tmp_path / "portal/specimens"
    shutil.copy(folder / "basic.check.ts", folder / "other.check.ts")
    with pytest.raises(ValueError):
        bindings(task, tmp_path, cfg)
