"""Recheck private V4-5/6 artifacts against saved local acceptance records, offline."""

import argparse
import json
from hashlib import sha256
from pathlib import Path

from aitp_ci.publication import check_artifact


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-pr", action="store_true", required=True)
    parser.add_argument("directories", type=Path, nargs="+")
    args = parser.parse_args()
    files = {
        sha256(f.read_bytes()).hexdigest(): f
        for d in args.directories
        for f in d.glob("*/candidate.zip")
        if f.stat().st_size <= 2**20 and not f.is_symlink()
    }
    for framework in ("native", "ui"):
        data = json.loads(Path(__file__).with_name(framework + "-results.json").read_text())
        for row in data["results"]:
            if row["status"] != "verified":
                continue
            key = row["artifact_sha256"]
            proof, _ = check_artifact(files[key], row["target"], key, row["candidate_sha256"])
            for field, value in proof.model_dump().items():
                if field in row and row[field] != value:
                    raise ValueError(f"Different {field}")
            print(framework, row["sample"], proof.verdict(), key)


if __name__ == "__main__":
    main()
