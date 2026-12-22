"""Audit paired DevFlow regression runs exported by cloud_metrics.sql."""

import json
import sys
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check(rows):
    controls = {}
    selected = []
    verified = []
    for row in rows:
        key = row["commit_sha"], row["root"]
        n = row["selected_instances"]
        total = row["total_instances"]
        results = row["results"] or {}
        if row["status"] == "passed" and row["root"] == "tests/e2e":
            require(len(set(row["ui_instances"])) == n, "Missing UI instance")
        if row["status"] == "passed":
            require(
                row["actions_run"]
                and row["git_linked"] == n
                and results == {"passed": n},
                f"Unmatched Git results in task {row['id']}",
            )
            if row["full_run"]:
                require(n == total, "Incomplete control")
                controls[key] = row
            elif not row["fallback"] and row["changes"] and row["baseline"]:
                selected.append((key, row))
        for attempt in row["repairs"] or []:
            if attempt["status"] != "verified":
                continue
            proof = attempt["verify"]
            require(
                row["actions_run"]
                and row["status"] == "failed"
                and results.get("failed")
                and attempt["usage"]["prompt_tokens"] > 0
                and attempt["operation"] == "replace_locator"
                and proof["passed"] == 3
                and proof["file_passed"]
                and proof["invariant"]
                and proof["clean"]
                and proof["candidate_sha256"]
                and proof["cleanup_sha256"]
                and len(set(proof["covered"])) == n
                and set(proof["covered"]) == set(row["ui_instances"]),
                f"Incomplete validation for repair {attempt['id']}",
            )
            if attempt["layer"] == "L2":
                require(
                    any(
                        a["id"] == attempt["parent"]
                        and a["layer"] == "L1"
                        and a["status"] in ("abandoned", "verify_failed")
                        for a in row["repairs"]
                    )
                    and "browser_navigate ok" in attempt["trace"]
                    and "browser_snapshot ok" in attempt["trace"],
                    "Missing escalation or browser evidence",
                )
            verified.append(attempt["layer"])
            print(
                f"task {row['id']} {attempt['layer']} verified, target 3/3, file {n}/{n}"
            )
    require(any(k[1] == "tests/api" for k in controls), "Missing API control")
    require(selected, "Missing selected UI run")
    for key, row in selected:
        require(key in controls, "Missing same-SHA control")
        control = controls[key]
        require(
            set(row["ui_instances"]) < set(control["ui_instances"]), "Invalid UI subset"
        )
        require(
            all(r.startswith("dependency:") for r in row["selection_reasons"]),
            "Unexpected selection source",
        )
        n, total = row["selected_instances"], control["selected_instances"]
        require(0 < n < total == row["total_instances"], "Invalid comparison")
        print(
            f"tasks {row['id']}/{control['id']} selected {n}/{total}, reduced {1 - n / total:.1%}"
        )
    require(set(verified) == {"L1", "L2"}, "Missing verified repair layer")


if __name__ == "__main__":
    check(json.loads(Path(sys.argv[1]).read_text()))
