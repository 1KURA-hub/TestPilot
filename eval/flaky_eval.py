import json

from ci_demo import ROOT, Demo


def main():
    demo = Demo()
    rows = []
    predicted = set()
    labels = {"unstable"}
    try:
        for step in range(1, 18):
            result, report = demo.execute(
                "stability.spec.ts", {"AITP_SAMPLE": str(step)}, str(step % 2) * 40
            )
            tests = report["results"]
            if len(tests) != 4 or any(x["status"] not in ("passed", "failed") for x in tests):
                raise RuntimeError("Incomplete test sample")
            keys = {r["test_key"]: r["title"].split(" > ")[-1] for r in tests}
            active = {
                keys[f["test_key"]]
                for f in demo.get(demo.root + "/flaky")
                if f["test_key"] in keys and f["quarantined"]
            }
            predicted.update(active)
            rows.append(
                dict(
                    step=step,
                    isolated=sorted(active),
                    blocked=result["gate"]["should_fail"],
                    results=[
                        dict(
                            title=keys[r["test_key"]],
                            status=r["status"],
                            retries=r["retry_count"],
                            isolated=r["quarantined"],
                        )
                        for r in tests
                    ],
                )
            )
            print(step, sorted(active), result["gate"], flush=True)
    finally:
        demo.close()
    tp, fp, fn = len(predicted & labels), len(predicted - labels), len(labels - predicted)
    if not tp + fp or not tp + fn:
        raise RuntimeError("No positive samples")
    metrics = dict(tp=tp, fp=fp, fn=fn, precision=tp / (tp + fp), recall=tp / (tp + fn))
    (ROOT / "flaky-report.json").write_text(json.dumps(dict(metrics=metrics, samples=rows), indent=2))
    print(metrics)
    if (
        metrics["precision"] < 0.9
        or metrics["recall"] != 1
        or any(
            row["blocked"] != (row["step"] in (2, 4, 7))
            or row["isolated"] != (["unstable"] if 5 <= row["step"] < 17 else [])
            for row in rows
        )
    ):
        raise SystemExit("Flaky gates failed")


if __name__ == "__main__":
    main()
