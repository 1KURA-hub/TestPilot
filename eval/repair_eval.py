"""Live model scores require real attempts. Missing credentials never produce a passing score."""

import json
import os
from collections import Counter

from ci_demo import ROOT, Demo


def main():
    demo = Demo()
    live = bool(os.getenv("AITP_LLM_API_KEY"))
    samples = []
    usage = Counter()
    previous = demo.get(demo.root + "/target/faults")

    def observe(label, report, expected):
        for row in report["results"]:
            title = row["title"].split(" > ")[-1]
            if title not in expected:
                if row["status"] != "passed":
                    raise RuntimeError("Unexpected failure outside evaluation set")
                continue
            attempts = [a for a in report["repairs"] if a["result_id"] == row["id"]]
            for a in attempts:
                usage[a["layer"]] += a["usage"]["prompt_tokens"] + a["usage"]["completion_tokens"]
            verified = [a for a in attempts if a["status"] in ("verified", "pr_opened")]
            samples.append(
                dict(
                    label=label,
                    title=title,
                    run_id=report["run"]["id"],
                    expected=expected[title],
                    predicted=row["triage"]["category"],
                    eligible=row["triage"]["repairable"],
                    attempts=[a["layer"] for a in attempts],
                    resolved=[a["layer"] for a in verified],
                    violation=any(
                        not a["verify"].get("invariant")
                        or a["verify"].get("passed") != 3
                        or not a["verify"].get("file_passed")
                        for a in verified
                    ),
                    duration_ms=sum(a["usage"]["duration_ms"] for a in attempts),
                )
            )
            print(label, title, samples[-1]["predicted"], samples[-1]["resolved"], flush=True)

    try:
        for flag in ("order_500", "boundary_bug"):
            demo.faults(**{flag: True})
            _, report = demo.execute("boundary.spec.ts", {}, repair=live)
            observe(flag, report, {"数量上限": "code_bug"})
        demo.faults(latency_ms=1500)
        _, report = demo.execute("negative.spec.ts", {}, repair=live)
        observe("negative", report, dict(slow="env_timeout", unknown="unknown", flaky="flaky"))
        for i in range(1, 9):
            demo.faults()
            _, report = demo.execute("checkout.spec.ts", dict(AITP_VARIANT=str(i)), repair=live)
            expected = {"确认下单": "script_outdated"}
            if i <= 6:
                expected["优惠券"] = "script_outdated"
            observe(i, report, expected)
    finally:
        demo.client.put(demo.root + "/target/faults", json=previous).raise_for_status()
        demo.close()
    positives = [s for s in samples if s["expected"] == "script_outdated"]
    negatives = [s for s in samples if s["expected"] != "script_outdated"]
    if len(positives) != 14 or len(negatives) != 5:
        raise SystemExit("Incomplete sample set")
    counts = Counter(layer for s in samples for layer in s["attempts"])
    metrics = dict(
        triage_accuracy=sum(s["expected"] == s["predicted"] for s in samples) / len(samples),
        misrouted=sum(bool(s["eligible"] or s["attempts"]) for s in negatives),
        invariance_violations=sum(s["violation"] for s in samples),
        attempts=dict(counts),
        tokens=dict(usage),
        false_fix_rate=None,
        l1_resolve_rate=None,
        total_resolve_rate=None,
        upgrade_rate=None,
        avg_tokens={},
    )
    complete = live and all(s["attempts"] for s in positives)
    if complete:
        metrics.update(
            false_fix_rate=sum(bool(s["resolved"]) for s in negatives) / len(negatives),
            l1_resolve_rate=sum("L1" in s["resolved"] for s in positives if s["label"] <= 6) / 12,
            total_resolve_rate=sum(bool(s["resolved"]) for s in positives) / 14,
            upgrade_rate=counts["L2"] / counts["L1"],
            avg_tokens={k: usage[k] / n for k, n in counts.items()},
        )
    (ROOT / "repair-report.json").write_text(
        json.dumps(
            dict(complete=complete, metrics=metrics, samples=samples), ensure_ascii=False, indent=2
        )
    )
    print(metrics)
    if not live:
        raise SystemExit("Live repair unverified: AITP_LLM_API_KEY is missing")
    if (
        not complete
        or metrics["triage_accuracy"] < 0.9
        or metrics["misrouted"]
        or metrics["invariance_violations"]
        or metrics["false_fix_rate"]
        or metrics["l1_resolve_rate"] < 0.7
        or metrics["total_resolve_rate"] < 0.85
        or not any("L2" in s["resolved"] for s in positives)
    ):
        raise SystemExit("Repair gates failed or L2 unverified")


if __name__ == "__main__":
    main()
