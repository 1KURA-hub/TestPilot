"""Exercise the shared component against a controlled UI defect and inventory prior evidence."""

import json
import os
import shutil
import subprocess
import tempfile
from hashlib import sha256
from pathlib import Path

import regression_api
from aitp_ci.cli import entries
from aitp_ci.indexer import Index
from aitp_ci.regression import selectors
from aitp_ci.sync import changes, collected
from aitp_protocol.inspection import RootConfig

HERE = Path(__file__).resolve().parent
SAMPLE = HERE / "sample-b"


def read(file):
    return json.loads((HERE / file).read_text())


def exercise(tmp):
    portal = tmp / "portal"
    shutil.copytree(
        SAMPLE / "portal", portal, ignore=shutil.ignore_patterns("results", "node_modules")
    )
    (portal / "node_modules").symlink_to(SAMPLE / "portal/node_modules")
    config = RootConfig.model_validate(read("sample-b/roots-both.json")[1])

    def git(*args):
        return subprocess.check_output(["git", "-C", str(tmp), *args], text=True).strip()

    def snapshot(label):
        git(
            "add",
            "portal/specimens",
            "portal/support",
            "portal/tsconfig.json",
            "portal/playwright.config.ts",
            "portal/package.json",
            "portal/package-lock.json",
        )
        git("-c", "user.name=AITP", "-c", "user.email=eval@localhost", "commit", "-qm", label)
        graph = Index(tmp, config)
        items = graph.build()
        manifest = tmp / "collection.json"
        subprocess.run(
            [str(portal / "node_modules/.bin/playwright"), "test", "--list", "--reporter=json"],
            cwd=portal,
            check=True,
            env={**os.environ, "PLAYWRIGHT_JSON_OUTPUT_FILE": str(manifest)},
            timeout=30,
        )
        collected(config, items, manifest)
        if graph.issues:
            raise ValueError(graph.issues)
        return git("rev-parse", "HEAD"), items

    def run(label, args):
        report = tmp / (label + ".json")
        result = subprocess.run(
            [
                str(portal / "node_modules/.bin/playwright"),
                "test",
                "--reporter=json",
                "--retries=0",
                "--workers=1",
                "--forbid-only",
                *args,
            ],
            cwd=portal,
            env={**os.environ, "PLAYWRIGHT_JSON_OUTPUT_FILE": str(report)},
            timeout=90,
        )
        raw = report.read_bytes()
        data = json.loads(raw)
        if data.get("errors"):
            raise RuntimeError("Runner error")
        rows = []
        for spec, test in entries(data["suites"]):
            (trial,) = test["results"]
            rows.append(
                dict(
                    title=spec["title"],
                    status=trial["status"],
                    assertion="toBeHidden" in trial.get("error", {}).get("message", ""),
                )
            )
        return dict(
            exit_code=result.returncode, report_sha256=sha256(raw).hexdigest(), results=rows
        )

    git("init", "-q")
    base, old = snapshot("Baseline")
    before = run("before", [])
    card = portal / "support/StockCard.ts"
    # Only the disposable UI fixture changes. Both original assertions stay intact.
    card.write_text(
        card.read_text().replace(
            "<summary>",
            """<summary onclick="if(this.parentElement.open) event.preventDefault()">""",
        )
    )
    head, items = snapshot("Inject broken collapse in shared UI")
    diff = changes(tmp, base, head)
    with regression_api.local() as c:
        impact, after = regression_api.exercise(
            c,
            config,
            base,
            old,
            head,
            items,
            diff,
            tmp,
            lambda selection: run("after", selectors(selection.model_dump(), config.workdir)),
        )
    if (
        impact.full
        or len(impact.tests) != 2
        or before["exit_code"]
        or len(before["results"]) != 2
        or any(r["status"] != "passed" for r in before["results"])
        or after["exit_code"] != 1
        or sorted(r["status"] for r in after["results"]) != ["failed", "passed"]
        or not any(r["assertion"] and r["title"].startswith("collapsing") for r in after["results"])
    ):
        raise RuntimeError((impact, before, after))
    return dict(
        baseline=base,
        commit_sha=head,
        paths=diff.paths,
        selected=[dict(name=t.name, reasons=t.reasons) for t in impact.tests],
        before=before,
        after=after,
    )


def main():
    repair = read("../repair-report.json")
    samples = repair["samples"]
    attempts = [s for s in samples if s["attempts"]]
    generation = []
    for filename in ("native-results.json", "ui-results.json"):
        for item in read(filename)["results"]:
            generation.append(
                dict(
                    sample=item["sample"],
                    status=item["status"],
                    commit_sha=item["commit_sha"],
                    evidence=filename,
                    reason=item.get("ui_blocker")
                    or next(
                        (
                            x.get("failure_step") or x["residue"]
                            for x in item.get("ui", [])
                            if x.get("residue") == "present"
                            or x.get("failure_step") not in (None, "assertion")
                        ),
                        None,
                    ),
                )
            )
    with tempfile.TemporaryDirectory() as d:
        shared = exercise(Path(d).resolve())
    data = dict(
        complete=False,
        shared_component=shared,
        triage=dict(
            n=len(samples),
            correct=sum(x["expected"] == x["predicted"] for x in samples),
            evidence="../repair-report.json",
        ),
        generation=dict(
            n=len(generation),
            verified=sum(x["status"] == "verified" for x in generation),
            samples=generation,
        ),
        repair=dict(
            n=len(attempts),
            resolved=sum(bool(s["resolved"]) for s in attempts),
            verified=repair["complete"],
        ),
        admission=dict(n=0, verified=False),
        unverified=["external Draft PR", "human merge", "default branch regression"],
    )
    if not repair["complete"]:
        data["unverified"].append("live model repair")
    (HERE / "report.json").write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    print("Shared component: 2 selected, 2 baseline passes, 1 injected product failure detected")
    print(
        "Historical evidence:",
        data["triage"],
        "generation",
        len(generation),
        "repair",
        len(attempts),
    )
    print("INCOMPLETE:", ", ".join(data["unverified"]))


if __name__ == "__main__":
    main()
