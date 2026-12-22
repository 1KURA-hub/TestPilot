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


def test_limited_snapshot_preserves_error_and_network(tmp_path):
    from evidence import attach, limit_snapshot

    trial = {"error": {"message": "locator.click: Timeout"}, "attachments": []}
    attach(trial, "aitp-network", '{"statuses":[200]}')
    attach(trial, "aitp-aria", '- heading "登录 DevFlow"\n- button "登录账号"')
    path = tmp_path / "report.json"
    tests = [{"results": [trial]}]
    path.write_text(json.dumps({"suites": [{"specs": [{"tests": tests}]}]}))
    limit_snapshot(path)
    saved = json.loads(path.read_text())["suites"][0]["specs"][0]["tests"][0][
        "results"
    ][0]
    assert saved["error"] == trial["error"]
    assert saved["attachments"][0] == trial["attachments"][0]
    assert (
        base64.b64decode(saved["attachments"][1]["body"]).decode()
        == '- heading "登录 DevFlow"\n'
    )


def test_response_waiter_requires_one_unambiguous_click_frame():
    from evidence import action_failure

    helper = "tests/e2e/src/pages/profile.page.ts"
    main = {"message": "page.waitForResponse: Timeout 4000ms"}
    click = {
        "message": "locator.click: Timeout\n waiting for getByRole('button')\n at follow (/repo/"
        + helper
        + ":17:64)"
    }
    trial = {"error": main, "errors": [main, click]}
    assert action_failure(trial, helper)["location"] == {"file": helper, "line": 17}
    assert action_failure(trial, "tests/not-the-frame.ts") == main
    assert (
        action_failure(
            {**trial, "errors": [main, click, {"message": "assertion failed"}]}, helper
        )
        == main
    )


def test_action_failure_picks_innermost_frame_for_same_file_caller():
    from evidence import action_failure

    helper = "tests/e2e/src/components/composer.modal.ts"
    main = {"message": "page.waitForResponse: Timeout 4000ms"}
    click = {
        "message": "locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('dialog', { name: '发布动态' }).getByRole('button', { name: '发布', exact: true })\n"
        "       at ../src/components/composer.modal.ts:25\n"
        f"        at ComposerModal.submit (/repo/{helper}:25:76)\n"
        f"        at ComposerModal.publish (/repo/{helper}:31:16)"
    }
    trial = {"error": main, "errors": [main, click]}
    res = action_failure(trial, helper)
    assert res["location"] == {"file": helper, "line": 25}
    assert res["message"] == click["message"]


def test_action_failure_reads_stack_field():
    from evidence import action_failure

    helper = "tests/e2e/src/components/composer.modal.ts"
    main = {"message": "page.waitForResponse: Timeout 4000ms"}
    click = {
        "message": "locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('button', { name: '发布', exact: true })",
        "stack": f"at ComposerModal.submit (/repo/{helper}:25:76)\n"
        f"at ComposerModal.publish (/repo/{helper}:31:16)",
    }
    trial = {"error": main, "errors": [main, click]}
    assert action_failure(trial, helper)["location"] == {"file": helper, "line": 25}


def test_match_failed_button_exact_regex_and_rejects_noise():
    from evidence import match_failed_button

    post_msg = (
        "TimeoutError: locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('dialog', { name: '发布动态' }).getByRole('button', { name: '发布', exact: true })"
    )
    assert match_failed_button(post_msg, "发布")
    assert not match_failed_button(post_msg, "0")
    assert not match_failed_button(post_msg, "发布动态")

    comment_msg = (
        "TimeoutError: locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('button', { name: '发表评论' })"
    )
    assert match_failed_button(comment_msg, "发表评论")
    assert not match_failed_button(comment_msg, "0")

    notify_msg = (
        "TimeoutError: locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('button', { name: '标记已读' })"
    )
    assert match_failed_button(notify_msg, "标记已读")
    assert not match_failed_button(notify_msg, "打开通知")

    follow_msg = (
        "TimeoutError: locator.click: Timeout 4000ms exceeded.\n"
        "  - waiting for getByRole('region', { name: '开发者资料' }).getByRole('button', { name: /^关注(?:\\s|$)/ })"
    )
    assert match_failed_button(follow_msg, "关注")
    assert not match_failed_button(follow_msg, "取消关注")
    assert not match_failed_button(follow_msg, "0")

    follow_with_code_frame = (
        follow_msg
        + "\n    > 17 |     await profile.getByRole(\"button\", { name: /^关注(?:\\s|$)/ }).click();\n"
        + "      20 |     await expect(profile.getByRole(\"button\", { name: /^取消关注(?:\\s|$)/ })).toBeVisible();"
    )
    assert match_failed_button(follow_with_code_frame, "关注")
    assert not match_failed_button(follow_with_code_frame, "取消关注")


def test_action_failure_accepts_test_ended_click_paired_with_wait_for_response():
    from evidence import action_failure

    helper = "tests/e2e/src/components/composer.modal.ts"
    main = {"message": "page.waitForResponse: Timeout 4000ms exceeded"}
    click = {
        "message": "Error: locator.click: Test ended.\n"
        "Call log:\n"
        "  - waiting for getByRole('dialog', { name: '发布动态' }).getByRole('button', { name: '发布', exact: true })\n"
        "       at ../src/components/composer.modal.ts:25\n"
        f"        at ComposerModal.submit (/repo/{helper}:25:72)\n"
        f"        at ComposerModal.publish (/repo/{helper}:31:16)"
    }
    trial = {"error": main, "errors": [main, click]}
    res = action_failure(trial, helper)
    assert res["location"] == {"file": helper, "line": 25}
    assert res["message"] == click["message"]
