"""Refuse missing evidence, skipped callers and false positives during scoring."""

import pytest
from score_matrix import failed, identities, verified


def row(title, *states):
    return {"title": title, "line": 7, "file": "flow.spec.ts", "statuses": list(states)}


def test_missing_duplicate_and_skipped_controls():
    passed = row("发布", "passed")
    with pytest.raises(ValueError):
        identities([passed, passed])
    with pytest.raises(ValueError):
        identities([row("评论", "skipped")])
    assert not failed([row("关注", "failed", "passed")])


def test_reject_partial_file_and_unproven_escalation():
    target = row("关注", "passed")
    both = [target, row("通知", "passed")]
    evidence = {
        "attempts": [
            {"layer": "L1", "failure": "ValueError"},
            {
                "layer": "L2",
                "op": {"value": "立即关注"},
                "before": "a",
                "after": "b",
                "usage": {"prompt_tokens": 15},
                "trace": [],
            },
        ],
        "execution": [row("关注", "failed", "failed", "failed")],
        "repeat": [[target], [target], [target]],
        "file": [target],
    }
    with pytest.raises(ValueError, match="escalation"):
        verified(evidence, identities(both))
    evidence["attempts"][-1]["trace"] = ["browser_navigate ok", "browser_snapshot ok"]
    with pytest.raises(ValueError, match="scope"):
        verified(evidence, identities(both))
    evidence["file"] = both
    assert verified(evidence, identities(both))
    evidence["repeat"][2] = [row("关注", "failed", "passed")]
    assert not verified(evidence, identities(both))
