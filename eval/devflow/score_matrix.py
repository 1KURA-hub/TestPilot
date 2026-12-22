"""Derive metrics from complete Actions evidence. No pooling with login drills."""

import json
import sys
from pathlib import Path

from scenarios import CASES, variants


def require(ok, message):
    if not ok:
        raise ValueError(message)


def identity(r):
    return r["file"], r["line"], r["title"]


def green(rows):
    return all(r["statuses"] == ["passed"] for r in rows)


def failed(rows):
    return {identity(r) for r in rows if r["statuses"][-1] in ("failed", "timedOut")}


def identities(rows):
    keys = {identity(r) for r in rows}
    require(
        len(keys) == len(rows)
        and all(
            r["statuses"] and set(r["statuses"]) <= {"passed", "failed", "timedOut"}
            for r in rows
        ),
        "Invalid or duplicate results",
    )
    return keys


def verified(row, baseline):
    if not row.get("attempts") or not row["attempts"][-1].get("op"):
        return False
    last = row["attempts"][-1]
    require(
        last["usage"]["prompt_tokens"] > 0 and last["before"] != last["after"],
        "Missing model or diff",
    )
    if last["layer"] == "L2":
        require(
            row["attempts"][0]["layer"] == "L1"
            and "failure" in row["attempts"][0]
            and {"browser_navigate ok", "browser_snapshot ok"} <= set(last["trace"]),
            "No escalation evidence",
        )
    target = failed(row["execution"])
    require(len(target) == 1 and len(row["repeat"]) == 3, "Wrong target count")
    file = next(iter(target))[0]
    require(
        all(identities(rows) == target for rows in row["repeat"])
        and identities(row["file"]) == {i for i in baseline if i[0] == file},
        "Incomplete scope",
    )
    return all(green(r) for r in row["repeat"]) and green(row["file"])


def score(jobs):
    require(
        set(jobs) == set(CASES)
        and len(
            {
                (j["sha"], j["run"], j["attempt"], j.get("runner_digest"))
                for j in jobs.values()
            }
        )
        == 1,
        "Missing flow or inconsistent SHA",
    )
    result = {
        "injected": 0,
        "detected": 0,
        "recalled": 0,
        "selected": 0,
        "total": 0,
        "drifts": 0,
        "triggered": 0,
        "healed": 0,
        "l1": 0,
        "l1_attempts": 0,
        "l2": 0,
        "l2_attempts": 0,
        "false_heals": 0,
        "negative_proposals": 0,
    }
    for flow, j in jobs.items():
        base = identities(j["baseline"])
        require(
            j["flow"] == flow
            and j["cleanup"]
            and len(base) == 13
            and green(j["baseline"]),
            "Incomplete job",
        )
        c = CASES[flow]
        require(
            j["source"] == f"web/src/{c.page}.jsx"
            and j["helper"] == f"tests/e2e/src/{c.helper}.ts"
            and j["action"] == c.action,
            "Unexpected source",
        )
        require(
            len({r["target"] for r in j["variants"].values()}) == 5, "Reused Git delta"
        )
        require(set(j["variants"]) == dict(variants(c)).keys(), "Missing variants")
        for key, row in j["variants"].items():
            require(
                row["paths"] == [j["source"]] and row["target"] != j["sha"],
                "Missing Git delta",
            )
            actual = identities(row["execution"])
            require(
                actual <= base
                and {i[2] for i in actual}
                == {t["name"].split(" / ")[-1] for t in row["selected"]},
                "Selection mismatch",
            )
            row["verified"] = verified(row, base)
            if key in ("disabled", "state"):
                require(identities(row["control"]) == base, "Incomplete full run")
                result["injected"] += 1
                result["selected"] += len(actual)
                result["total"] += len(base)
                truth = failed(row["control"])
                hit = bool(truth & failed(row["execution"]))
                result["detected"] += bool(truth)
                result["recalled"] += hit
                result["negative_proposals"] += any(
                    a.get("op") is not None for a in row["attempts"]
                )
                result["false_heals"] += int(row["verified"] and bool(truth))
                row["hit"] = hit
            else:
                result["drifts"] += 1
                result["triggered"] += bool(failed(row["execution"]))
                result["l1_attempts"] += any(
                    a["layer"] == "L1" for a in row["attempts"]
                )
                result["l2_attempts"] += any(
                    a["layer"] == "L2" for a in row["attempts"]
                )
                if row["verified"]:
                    require(
                        row["attempts"][-1]["op"]["value"] == c.labels[int(key[-1])],
                        "Wrong semantic target",
                    )
                    result["healed"] += 1
                    result[row["attempts"][-1]["layer"].lower()] += 1
    require(result["detected"] > 0, "No detectable defect denominator")
    return result


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    jobs = {
        f: json.loads((folder / f"evidence-{f}" / "summary.json").read_text())
        for f in CASES
    }
    results = score(jobs)
    print(json.dumps(results, indent=2))
    Path(sys.argv[2]).write_text(
        json.dumps({"metrics": results, "jobs": jobs}, indent=2, ensure_ascii=False)
        + "\n"
    )
