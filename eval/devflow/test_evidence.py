import base64
import json
import zipfile

from evidence import enrich


def test_trial_evidence_is_scoped_and_preserves_failures(tmp_path):
    root = tmp_path / "test-results"
    root.mkdir()
    context = root / "error-context.md"
    context.write_text('# Page snapshot\n\n```yaml\n- button "登录账号"\n```')
    trace = root / "trace.zip"
    with zipfile.ZipFile(trace, "w") as z:
        z.writestr(
            "0-trace.network",
            "\n".join(
                json.dumps({"snapshot": {"response": {"status": code}, "time": 100}})
                for code in (200, 503)
            ),
        )
    trial = {
        "error": {"message": "locator.click: Timeout"},
        "attachments": [
            {"name": "trace", "path": str(trace)},
            {"name": "error-context", "path": str(context)},
        ],
    }
    enrich(trial, root / "unrelated")
    assert len(trial["attachments"]) == 2
    enrich(trial, root)
    net = json.loads(base64.b64decode(trial["attachments"][2]["body"]))
    assert net == {
        "slow": False,
        "failed": False,
        "statuses": [200, 503],
        "target_present": True,
    }
    context.write_text(
        '# Page snapshot\n\n```yaml\n- button "登录账号"\n- button "注册"\n```'
    )
    trial["attachments"] = trial["attachments"][:2]
    enrich(trial, root)
    net = json.loads(base64.b64decode(trial["attachments"][2]["body"]))
    assert not net["target_present"]
