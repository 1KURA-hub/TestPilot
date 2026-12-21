"""Claim/report in a protected job. Only pass the selection to unprivileged execution."""

import json
import os
import re
from pathlib import Path

from aitp_protocol.inspection import Relative
from pydantic import TypeAdapter

from .cli import api
from .inspection import Checkout, github_payload, scan


def selectors(selection, workdir):
    if selection["full"]:
        return []
    args = set()
    for t in selection["tests"]:
        path = TypeAdapter(Relative).validate_python(t["path"])
        rel = "./" + Path(path).relative_to(workdir).as_posix()
        if selection["framework"] == "pytest":
            if not re.fullmatch(r"\w+(\.\w+)*", t["name"]):
                raise ValueError("Unsupported test identity")
            args.add(rel + "::" + t["name"].replace(".", "::"))
        else:
            args.add(re.escape(rel[2:]) + ":" + str(int(t["line"])))
    if not args:
        raise ValueError("Missing Git tests")
    return sorted(args)


def command(args):
    source = github_payload(Path.cwd(), scan(Path.cwd())).model_dump(exclude={"description"})
    source["run_id"] = int(os.environ["GITHUB_RUN_ID"])
    endpoint = f"repositories/{args.repository}/regressions/{args.id}"
    if args.group:
        result = api(
            "POST",
            endpoint + "/report",
            json=dict(source, lease=args.lease.read_text(), group_id=args.group),
        )
        print(result["status"])
        return int(result["status"] != "passed")
    grant = api("POST", endpoint + "/claim", json=source)
    args.lease.touch(mode=0o600, exist_ok=False)
    args.lease.write_text(grant["lease"])
    directory = TypeAdapter(Relative).validate_python(grant["workdir"])
    Checkout(Path.cwd()).path(directory)
    choice = grant["selection"]
    print(
        json.dumps(
            dict(
                workdir=directory,
                framework=choice["framework"],
                full=choice["full"],
                selectors=selectors(choice, directory),
            )
        )
    )
    return 0
