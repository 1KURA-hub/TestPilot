import json
from pathlib import Path

import pytest
from aitp_ci.regression import selectors
from aitp_ci.shared import resolve, review
from aitp_ci.sync import changes
from aitp_ci.verify import ast
from aitp_protocol import ScopedOp
from aitp_protocol.snapshot import digest

DEMO = Path(__file__).parents[1] / "examples/github-demo"
FILE = "portal/support/StockCard.ts"


def test_scoped_edit_and_ambiguous_frame():
    source = """class StockCard {
    async expand() {
        await this.page.getByText('before').click()
        await expect(this.page.getByText('after')).toBeVisible()
    }
}"""
    options = dict(owner="StockCard.expand", cwd=DEMO)
    ref = ast(source, FILE, "test", 3, **options)
    op = ScopedOp(
        file=FILE,
        symbol="1-" + digest("test"),
        line=3,
        fingerprint=ref["fingerprint"],
        op="replace_locator",
        strategy="text",
        value="after",
        within=None,
    )
    result = ast(source, FILE, "test", 3, op, **options)["updated"]
    assert result == source.replace(ref["old"], 'this.page.getByText("after",{exact:true})')
    for bad, line in [
        (source, 4),
        (source.replace("'before'", "factory()"), 3),
        (source.replace(ref["old"], "this.shared"), 3),
        (source.replace(".click()", ".click(); await this.page.getByLabel('extra').click()"), 3),
    ]:
        with pytest.raises(ValueError):
            ast(bad, FILE, "test", line, **options)
    action = dict(path=FILE, line=3)
    with pytest.raises(ValueError):
        resolve(dict(actions=[action, action]), dict(file="/tmp/" + FILE, line=3))
    assert resolve(dict(actions=[action]), dict(file="/tmp/" + FILE, line=3)) == action


def test_report_requires_each_caller_and_clean_teardown(tmp_path):
    def write(name, value):
        (tmp_path / name).write_text(json.dumps(value))

    def report(*ids):
        return dict(
            suites=[
                dict(
                    specs=[
                        dict(
                            id=i,
                            tests=[
                                dict(
                                    projectName="p",
                                    expectedStatus="passed",
                                    results=[dict(status="passed", retry=0)],
                                )
                            ],
                        )
                        for i in ids
                    ]
                )
            ]
        )

    (tmp_path / "candidate.ts").write_text("checked")
    a, b = digest("a@p"), digest("b@p")
    common = dict(baseline="a" * 40, candidate_sha256=digest("checked"), item=10)
    write("manifest.json", dict(common, action=dict(instances=[a, b]), target=a))
    for i in range(3):
        write(f"target-{i}.json", report("a"))
    write("exit-codes.json", [0] * 4)
    write("regression.json", report("a"))
    with pytest.raises(ValueError, match="caller"):
        review(tmp_path)
    write("regression.json", report("a", "b"))
    write("cleanup.json", dict(common, result="verified", residue="present"))
    with pytest.raises(ValueError, match="cleanup"):
        review(tmp_path)
    write("cleanup.json", dict(common, result="verified", residue="none"))
    assert review(tmp_path)["covered"] == sorted([a, b])
    write("target-1.json", report("b"))
    with pytest.raises(ValueError, match="target"):
        review(tmp_path)


def test_git_selectors(tmp_path):
    assert changes(tmp_path, "--unsafe", "a" * 40) is None
    assert selectors({"full": True}, ".") == []
    choice = dict(
        full=False, framework="pytest", tests=[dict(path="ledger/tests/x.py", name="X.test")]
    )
    assert selectors(choice, "ledger") == ["./tests/x.py::X::test"]
    with pytest.raises(ValueError):
        selectors(choice, "other")


@pytest.mark.parametrize(
    ("path", "owner", "receiver", "label"),
    [
        ("components/composer.modal", "ComposerModal.submit", "this.dialog", '"发布"'),
        ("pages/profile.page", "ProfilePage.follow", "profile", r"/^关注(?:\s|$)/"),
        ("pages/notifications.page", "NotificationsPage.markRead", "item", '"标记已读"'),
    ],
)
def test_scoped_button_preserves_existing_receiver(path, owner, receiver, label):
    file = f"tests/e2e/src/{path}.ts"
    cls, method = owner.split(".")
    source = f"""class {cls} {{
    async {method}() {{
        await {receiver}.getByRole("button", {{ name: {label} }}).click()
        await expect({receiver}).toBeVisible()
    }}
}}"""
    ref = ast(source, file, "test", 3, owner=owner, cwd=DEMO)
    op = ScopedOp(
        file=file,
        symbol="1-" + digest(owner),
        line=3,
        fingerprint=ref["fingerprint"],
        op="replace_locator",
        strategy="button",
        value="下一步",
        within=None,
    )
    result = ast(source, file, "test", 3, op, owner=owner, cwd=DEMO)["updated"]
    assert result == source.replace(ref["old"], receiver + """.getByRole('button',{name:"下一步",exact:true})""")
    with pytest.raises(ValueError):
        ast(source, file, "test", 3, op.model_copy(update={"within": "different"}), owner=owner, cwd=DEMO)
    with pytest.raises(ValueError):
        ast(source.replace(receiver, "arbitrary"), file, "test", 3, owner=owner, cwd=DEMO)
