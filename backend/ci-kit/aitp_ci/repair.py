import asyncio
import base64
import difflib
import json
import os
import subprocess
import tempfile
from pathlib import Path

from aitp_protocol import Op, ScopedOp
from aitp_protocol.snapshot import digest

from aitp_ci.cli import api, comment, entries
from aitp_ci.llm_gateway import Gateway, clean
from aitp_ci.verify import ast, sources, target_file, verify, workspace


def git(*args, **kwargs):
    return subprocess.check_output(["git", *args], text=True, **kwargs).strip()


def attachment(trial, name):
    for a in trial.get("attachments", []):
        if a.get("name") != name:
            continue
        if "body" in a:
            return base64.b64decode(a["body"])
        root = Path("test-results").resolve()
        path = Path(a["path"])
        if not path.is_file():
            # Cross-job artifacts are downloaded into a different runner directory.
            if "test-results" not in path.parts:
                continue
            path = root.joinpath(*path.parts[path.parts.index("test-results") + 1 :])
        if (
            path.resolve().is_relative_to(root)
            and path.is_file()
            and path.stat().st_size <= 2097152
        ):
            return path.read_bytes()
    return b""


def failure_data(failure, report, scoped=False):
    matches = [
        t
        for s, t in entries(report["suites"])
        if s["line"] == failure["line"]
        and s["file"] == failure["file"]
        and s["title"] == failure["title_path"][-1]
        and t["projectName"] == failure["project"]
    ]
    if len(matches) != 1:
        raise ValueError("Ambiguous failure")
    trial = matches[0]["results"][-1]
    loc = trial["error"]["location"]
    if scoped:
        return loc, trial
    if not loc["file"].replace(chr(92), "/").endswith("/tests/" + failure["file"]):
        raise ValueError("Failure outside test file")
    return loc["line"], trial


def post_status(item, status, **fields):
    return api("PATCH", f"repair/attempts/{item}", json=dict(status=status, **fields))


def evidence(item, kind, raw):
    if raw and len(raw) <= 2097152:
        return api(
            "POST",
            f"repair/attempts/{item}/evidence",
            params={"kind": kind},
            files={"file": ("shot.png", raw, "image/png")},
        )["artifact_id"]


async def candidate(layer, bid, failure, trial, source, line, changes, parent, prior, action=None):
    gateway = Gateway()
    reason = "No safe candidate"
    op = None
    diff = ""
    updated = source
    file = action["path"] if action else "tests/" + failure["file"]
    title = failure["title_path"][-1]
    context = {}
    try:
        params = {}
        if action:
            # Never load a checkout-supplied TypeScript package in the model job.
            modules = Path(os.environ["AITP_NODE_MODULES"]).resolve(strict=True)
            if modules.is_relative_to(Path.cwd()) or not (modules / "typescript").is_dir():
                raise ValueError("Expected trusted TypeScript installation")
            params = dict(owner=action["method"], cwd=modules.parent)
        ref = ast(source, file, title, line, **params)
        if action and ref["fingerprint"] != action["fingerprint"]:
            raise ValueError("Stale Git action")
        snapshot = attachment(trial, "aitp-aria") or attachment(trial, "error-context")
        if action and not snapshot:
            raise ValueError("Missing snapshot")
        context = dict(
            title=title,
            locator=ref["old"],
            error=trial["error"]["message"][:2048],
            source=[] if action else source.splitlines()[max(0, line - 16) : line + 15],
            aria=snapshot[:6000].decode(errors="ignore"),
            changes=changes,
            previous=prior,
        )
        if layer == "L1":
            choice = await gateway.choose(context)
        else:
            from aitp_ci.agent import explore

            url = attachment(trial, "page-url").decode() or os.environ["AITP_PREVIEW_URL"]
            choice = await explore(gateway, context, url)
        reason = clean(choice.reason)
        if choice.action != "abandon":
            if choice.action == "replace_locator":
                scene = context.get("preview", context["aria"])
                if (
                    (action and scene.count(choice.value) != 1)
                    or choice.value not in scene
                    or (choice.within and choice.within not in scene)
                ):
                    raise ValueError("No target evidence")
            op = (ScopedOp if action else Op)(
                **({"symbol": action["symbol"]} if action else {}),
                file=file,
                line=line,
                fingerprint=ref["fingerprint"],
                op=choice.action,
                strategy=choice.strategy,
                value=choice.value,
                within=choice.within,
            )
            updated = ast(source, file, title, line, op, **params)["updated"]
            diff = clean(
                "".join(
                    difflib.unified_diff(
                        source.splitlines(True), updated.splitlines(True), file, file, n=0
                    )
                )
            )
    except Exception as exc:
        reason = "Repair stopped: " + type(exc).__name__
        if action and str(exc) in {
            "Missing snapshot",
            "Stale Git action",
            "No target evidence",
            "AST policy rejected edit",
            "Expected trusted TypeScript installation",
        }:
            reason = "Repair stopped: " + str(exc)
        op = None
        updated = source
    result = api(
        "POST",
        "repair/attempts",
        json=dict(
            build_id=bid,
            result_id=failure["result_id"],
            layer=layer,
            parent_id=parent,
            ops=[op.model_dump()] if op else [],
            candidate_sha256=digest(updated) if op and action else None,
            diff=diff,
            reason=reason,
            usage=gateway.usage(),
            trace=gateway.trace,
        ),
    )
    print(layer, result["id"], result["status"], reason, gateway.usage())
    if result["status"] != "proposed":
        op = None
    return result["id"], op, updated, reason, diff, gateway.usage()


def publish(bid, context, verified, expected):
    branch = f"aitp/repair/{bid}"
    paths = sorted({"tests/" + f["file"] for f, *_ in verified})
    env = {
        **os.environ,
        "GIT_AUTHOR_NAME": "aitp-ci",
        "GIT_AUTHOR_EMAIL": "aitp-ci@users.noreply.github.com",
        "GIT_COMMITTER_NAME": "aitp-ci",
        "GIT_COMMITTER_EMAIL": "aitp-ci@users.noreply.github.com",
    }
    with tempfile.TemporaryDirectory() as index_dir:
        env["GIT_INDEX_FILE"] = str(Path(index_dir) / "index")
        git("read-tree", "HEAD", env=env)
        for name in paths:
            blob = (
                subprocess.check_output(
                    ["git", "hash-object", "-w", "--stdin"], input=expected[name]
                )
                .decode()
                .strip()
            )
            git("update-index", "--cacheinfo", f"100644,{blob},{name}", env=env)
        tree = git("write-tree", env=env)
    commit = git(
        "commit-tree", tree, "-p", "HEAD", "-m", f"Repair Playwright tests for build {bid}", env=env
    )
    ref = "refs/heads/" + branch
    remote = git("ls-remote", "--heads", "origin", ref)
    if remote:
        git("fetch", "--no-tags", "origin", ref)
        if (
            git("rev-parse", "FETCH_HEAD^{tree}") != tree
            or git("rev-parse", "FETCH_HEAD^") != context["commit_sha"]
        ):
            raise ValueError("Existing repair branch does not match the verified patch")
    else:
        git("push", "origin", f"{commit}:{ref}")
    url = os.environ["AITP_URL"].rstrip("/")
    body = [f"Build {bid} · script_outdated · 3/3 + file regression passed"]
    for f, item, layer, diff, usage, photos in verified:
        body.append(
            f"{layer} · attempt {item} · {usage['prompt_tokens'] + usage['completion_tokens']} tokens\n\n"
            + "\n".join("    " + line for line in diff.splitlines())
        )
        for kind, key in photos.items():
            if key:
                body.append(f"[{kind}]({url}/api/v1/runs/{context['run_id']}/artifacts/{key})")
    body.append(f"[Private evidence]({url}/api/v1/runs/{context['run_id']}/report)")
    existing = json.loads(
        subprocess.check_output(
            [
                "gh",
                "pr",
                "list",
                "--head",
                branch,
                "--base",
                context["branch"],
                "--state",
                "all",
                "--json",
                "url,headRefOid,isCrossRepository",
            ],
            text=True,
        )
    )
    if existing:
        expected_head = remote.split()[0] if remote else commit
        if (
            len(existing) != 1
            or existing[0]["isCrossRepository"]
            or existing[0]["headRefOid"] != expected_head
        ):
            raise ValueError("Ambiguous repair PR")
        pr = existing[0]["url"]
    else:
        pr = subprocess.check_output(
            [
                "gh",
                "pr",
                "create",
                "--draft",
                "--head",
                branch,
                "--base",
                context["branch"],
                "--title",
                f"Repair Playwright locators for build {bid}",
                "--body",
                "\n\n".join(body),
            ],
            text=True,
        ).strip()
    for _, item, *_ in verified:
        post_status(item, "pr_opened", pr_url=pr)
    comment(
        context["pr_number"],
        f"Original CI failed · script_outdated · [Report]({url}{context['report_url']}) · [Repair PR]({pr})",
    )


async def repair(args):
    bid = args.build_id
    context = api("GET", f"builds/{bid}/repair-context")
    if not context["failures"]:
        print("No eligible failures")
        return 0
    if context.get("grouped"):
        from .shared import prepare

        return await prepare(args, context)
    attempts = [a for f in context["failures"][:5] for a in f["previous"]]
    ready = [a for a in attempts if a["status"] in ("verified", "pr_opened")]
    if ready and (args.no_pr or all(a["status"] == "pr_opened" for a in ready)):
        return 0
    if not ready and not os.getenv("AITP_LLM_API_KEY"):
        raise ValueError("Missing AITP_LLM_API_KEY")
    if os.getenv("GITHUB_EVENT_NAME") and os.environ["GITHUB_EVENT_NAME"] not in (
        "push",
        "schedule",
        "pull_request",
    ):
        raise ValueError("Untrusted event")
    if not args.no_pr or os.getenv("GITHUB_ACTIONS"):
        if (
            os.environ.get("GITHUB_REPOSITORY") != context["repo"]
            or git("rev-parse", "HEAD") != context["commit_sha"]
            or git("status", "--porcelain", "--", "tests")
            or not os.getenv("GH_TOKEN")
        ):
            raise ValueError("Requires trusted clean checkout")
        if os.getenv("GITHUB_EVENT_NAME") == "pull_request":
            pr = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())["pull_request"]
            if pr["head"]["repo"]["full_name"] != context["repo"]:
                raise ValueError("Fork PR")
    report = json.loads(Path("aitp-report.json").read_text())
    changes = ""
    if context["last_green"] and not args.no_pr:
        try:
            changes = git(
                "diff",
                "--no-ext-diff",
                context["last_green"],
                "HEAD",
                "--",
                "*.html",
                "*.tsx",
                "*.jsx",
                "*.vue",
                "*.svelte",
                ":!tests/",
            )[:4096]
        except subprocess.CalledProcessError:
            pass
    with tempfile.TemporaryDirectory() as work:
        tmp = Path(work).resolve()
        workspace(tmp)
        expected = sources(tmp)
        pending = []
        failures = context["failures"][:5]
        if ready:
            # Reconstruct in original patch order. Never mix a retry with new suggestions.
            failures = sorted(
                failures,
                key=lambda f: min(
                    (a["id"] for a in f["previous"] if a in ready), default=float("inf")
                ),
            )
        for failure in failures:
            saved = next((a for a in failure["previous"] if a in ready), None)
            if not saved and (ready or failure["previous"]):
                continue
            name = "tests/" + failure["file"]
            target_file(name)
            path = tmp / name
            if sources(tmp) != expected or name not in expected:
                raise ValueError("Unexpected file change")
            source = expected[name].decode()
            line, trial = failure_data(failure, report)
            if saved:
                if len(saved["ops"]) != 1:
                    raise ValueError("Missing original operation")
                op = Op.model_validate(saved["ops"][0])
                updated = ast(source, name, failure["title_path"][-1], line, op)["updated"]
                expected[name] = updated.encode()
                path.write_bytes(expected[name])
                diff = clean(
                    "".join(
                        difflib.unified_diff(
                            source.splitlines(True), updated.splitlines(True), name, name, n=0
                        )
                    )
                )
                pending.append((failure, saved["id"], saved["layer"], diff, saved["usage"], {}))
                continue
            parent = prior = None
            for layer in ["L1", "L2"] if args.max_layer == "L2" else ["L1"]:
                item, op, updated, reason, diff, usage = await candidate(
                    layer, bid, failure, trial, source, line, changes, parent, prior
                )
                parent, prior = item, reason
                if not op:
                    if reason.startswith("Repair stopped"):
                        break
                    continue
                candidate_files = {**expected, name: updated.encode()}
                path.write_bytes(candidate_files[name])
                try:
                    n, pic = verify(tmp, failure, expected=candidate_files, original=report)
                except (OSError, ValueError, subprocess.TimeoutExpired):
                    for other in [item] + [p[1] for p in pending]:
                        post_status(other, "abandoned")
                    return 1
                if n == 3:
                    expected = candidate_files
                    photos = dict(
                        before=evidence(item, "before", attachment(trial, "screenshot")),
                        after=evidence(item, "after", pic),
                    )
                    pending.append((failure, item, layer, diff, usage, photos))
                    break
                path.write_bytes(expected[name])
                post_status(
                    item,
                    "verify_failed",
                    verify=dict(passed=min(n, 3), file_passed=False, invariant=True),
                )
                prior = "Verification failed for " + op.model_dump_json()
        if not pending:
            return 1
        try:
            checked = [
                verify(tmp, f, expected=expected, original=report)[0] == 3 for f, *_ in pending
            ]
            files = {f["file"]: f for f, *_ in pending}
            ok = all(checked) and all(
                verify(tmp, f, True, expected=expected, original=report)[0] > 0
                for f in files.values()
            )
        except (OSError, ValueError, subprocess.TimeoutExpired):
            if not ready:
                for _, item, *_ in pending:
                    post_status(item, "abandoned")
            return 1
        for valid, (f, item, layer, diff, usage, photos) in zip(checked, pending):
            if ready:
                continue
            post_status(
                item,
                "verified" if ok else "verify_failed",
                verify=dict(passed=3 if valid else 0, file_passed=ok, invariant=True),
            )
            print(layer, item, "verified" if ok else "verify_failed", diff)
        if ok and not args.no_pr:
            publish(bid, context, pending, expected)
        return int(not ok)


def command(args):
    return asyncio.run(repair(args))
