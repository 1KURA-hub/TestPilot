import json
import os
import re
import shutil
import subprocess
from collections import Counter
from pathlib import Path

from aitp_ci.cli import entries


def safe_env():
    return {
        k: v
        for k, v in os.environ.items()
        if k
        in {
            "PATH",
            "HOME",
            "TMPDIR",
            "CI",
            "LANG",
            "PLAYWRIGHT_BROWSERS_PATH",
            "AITP_TARGET_BASE",
            "AITP_VARIANT",
        }
    }


def target_file(file):
    root = Path("tests")
    path = Path(file)
    if (
        root.is_symlink()
        or not path.resolve().is_relative_to(root.resolve())
        or path.resolve() != path.absolute()
    ):
        raise ValueError("Test file outside tests")
    return path


def ast(source, file, title, line, op=None, *, owner=None, cwd=None):
    body = dict(
        owner=owner,
        source=source,
        file=file,
        title=title,
        line=line,
        op=op.model_dump() if op else None,
    )
    output = subprocess.run(
        ["node", str(Path(__file__).with_name("ast.cjs"))],
        input=json.dumps(body),
        cwd=cwd,
        env=safe_env(),
        timeout=10,
        text=True,
        capture_output=True,
    )
    if output.returncode:
        raise ValueError("AST policy rejected edit")
    return json.loads(output.stdout)


def workspace(tmp):
    for entry in Path.cwd().iterdir():
        if entry.name in ("tests", "package.json", "tsconfig.json") or entry.name.startswith(
            "playwright.config."
        ):
            if entry.is_symlink() or (
                entry.is_dir() and any(x.is_symlink() for x in entry.rglob("*"))
            ):
                raise ValueError("Symlinks not allowed")
            if entry.is_dir():
                shutil.copytree(entry, tmp / entry.name)
            else:
                shutil.copy2(entry, tmp / entry.name)
    (tmp / "node_modules").symlink_to(Path("node_modules").resolve(), target_is_directory=True)


def sources(tmp):
    root = tmp / "tests"
    if root.is_symlink() or not root.is_dir():
        raise ValueError("Missing test directory")
    files = {}
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("Symlink in test directory")
        if path.is_file() and path.suffix in (".ts", ".tsx", ".js", ".mjs", ".cjs"):
            files[path.relative_to(tmp).as_posix()] = path.read_bytes()
    return files


def identities(report, file):
    return Counter(
        (test["projectName"], spec["file"], spec["line"], spec["title"])
        for spec, test in entries(report["suites"])
        if spec["file"] == file
    )


def verify(tmp, failure, whole=False, *, expected, original):
    if sources(tmp) != expected:
        raise ValueError("Test sources changed before verification")
    file = "tests/" + failure["file"]
    cmd = [
        str(tmp / "node_modules/.bin/playwright"),
        "test",
        re.escape(file) + "$",
        "--retries=0",
        "--workers=1",
        "--forbid-only",
        "--reporter=json",
    ]
    if not whole:
        cmd += [
            "--project",
            failure["project"],
            "--grep",
            re.escape(failure["title_path"][-1]) + "$",
            "--repeat-each=3",
        ]
    output = tmp / "aitp-verify.json"
    output.unlink(missing_ok=True)
    result = subprocess.run(
        cmd,
        cwd=tmp,
        env={**safe_env(), "AITP_VERIFY": "1", "PLAYWRIGHT_JSON_OUTPUT_FILE": str(output)},
        timeout=180,
        capture_output=True,
    )
    if sources(tmp) != expected:
        raise ValueError("Test sources changed during verification")
    if not output.exists() or output.is_symlink():
        return 0, None
    report = json.loads(output.read_text())
    rows = list(entries(report["suites"]))
    if result.returncode or report.get("errors") or not rows:
        return 0, None
    if whole and identities(report, failure["file"]) != identities(original, failure["file"]):
        return 0, None
    pic = None
    for spec, t in rows:
        if spec["file"] != failure["file"] or len(t["results"]) != 1:
            return 0, None
        if not whole and (
            spec["title"] != failure["title_path"][-1]
            or t["projectName"] != failure["project"]
            or spec["line"] != failure["line"]
        ):
            return 0, None
        trial = t["results"][0]
        if trial["status"] != "passed" or t.get("expectedStatus") != "passed":
            return 0, None
        for a in trial.get("attachments", []):
            if a["name"] == "screenshot" and a.get("path"):
                p = tmp / a["path"]
                if p.resolve().is_relative_to((tmp / "test-results").resolve()) and p.is_file():
                    pic = p.read_bytes()
    return len(rows), pic
