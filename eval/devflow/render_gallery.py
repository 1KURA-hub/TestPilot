"""Render a self-contained report from a restricted symbol export and scored CI evidence."""

import argparse
import base64
import hashlib
import json
import re
from pathlib import Path

from scenarios import CASES, variants
from score_matrix import require, score

here = Path(__file__).parent


def render(catalog, evidence, pr, quality):
    require(
        len({x["sha"] for x in catalog}) == 1
        and sum(x["instances"] for x in catalog) == 59
        and sum(x["kind"] == "test" for x in catalog) == 52,
        "Unexpected snapshot",
    )
    keys = {"id", "name", "path", "kind", "line", "instances", "sha", "deps"}
    for x in catalog:
        require(
            set(x) == keys
            and x["path"].startswith(("tests/api/", "tests/e2e/"))
            and re.fullmatch("[0-9a-f]{40}", x["sha"]),
            "Reject unknown catalog fields",
        )
    jobs = evidence.get("jobs", {})
    metrics = score(jobs) if jobs else None
    if jobs:
        require(
            metrics == evidence["metrics"]
            and all(j["sha"] == catalog[0]["sha"] for j in jobs.values()),
            "Unmatched metrics",
        )
    require(
        quality["conclusion"] == "success"
        and quality["sha"] == catalog[0]["sha"]
        and all(j["conclusion"] == "success" for j in quality["jobs"])
        and sum(j.get("passed", 0) for j in quality["jobs"])
        == sum(x["instances"] for x in catalog),
        "Mismatched CI summary",
    )
    payload = {
        "catalog": catalog,
        "jobs": jobs,
        "deltas": {f: dict(variants(CASES[f])) for f in jobs},
        "pr": pr,
        "quality": quality["id"],
        "checks": quality["jobs"],
        "metrics": metrics,
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    tokens = (
        (here.parents[1] / "docs/UI_DESIGN_SYSTEM.md")
        .read_text()
        .split("```css", 1)[1]
        .split("```", 1)[0]
    )
    page = (
        (here / "gallery.html")
        .read_text()
        .replace("/* TOKENS */", tokens)
        .replace("/* DATA */", raw)
    )

    script = page.split("<script>")[1].split("</script>")[0]
    checksum = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    policy = f"default-src 'none'; script-src 'sha256-{checksum}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    return page.replace(
        '<meta charset="utf-8" />',
        f'<meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="{policy}">',
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("catalog", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--evidence", type=Path)
    p.add_argument("--pr", type=int)
    p.add_argument("--quality", type=Path, default=here / "quality.json")
    args = p.parse_args()
    args.output.write_text(
        render(
            json.loads(args.catalog.read_text()),
            json.loads(args.evidence.read_text()) if args.evidence else {},
            args.pr,
            json.loads(args.quality.read_text()),
        )
    )
