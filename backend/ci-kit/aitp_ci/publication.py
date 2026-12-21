"""Trusted publisher. Read verified bytes, never import or execute the candidate."""

import argparse
import base64
import io
import json
import os
import stat
import zipfile
from hashlib import sha256
from pathlib import Path, PurePosixPath

import httpx
from aitp_protocol.generation import Evidence
from aitp_protocol.publication import (
    Publication,
    PublicationSource,
    PullEvent,
    RepairPublication,
)

from .cli import api
from .inspection import github_payload, scan


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verified(task, artifact):
    p = Publication.model_validate(task["publication"])
    approval = task["approval"]
    a = task["attempts"][-1]
    req = task["request"]
    require(
        sha256(json.dumps(approval["evidence"], sort_keys=True).encode()).hexdigest()
        == p.approval_digest
        and sha256(json.dumps(a["evidence"], sort_keys=True).encode()).hexdigest()
        == p.evidence_digest
        and approval["evidence"]["native"]
        and not approval["evidence"]["blockers"]
        and task["id"] == p.generation_id
        and task["repository_id"] == p.repository_id
        and not task["stale"]
        and approval["status"] == "confirmed"
        and approval["version"] == p.version
        and a["number"] == p.attempt
        and a["status"] == "verified"
        and a["report_url"]
        and req["commit_sha"] == p.baseline
        and req["target_path"] == p.path
        and req["root"] == p.root
        and task["scenario_id"] == p.scenario_id
        and PurePosixPath(p.path).is_relative_to(p.root)
        and PurePosixPath(p.path).is_relative_to(p.workdir),
        "Stale approval",
    )
    target = PurePosixPath(p.path)
    if req["framework"] == "pytest":
        target = target.relative_to(p.workdir)
    proof, candidate = check_artifact(artifact, str(target), p.artifact_sha256, p.candidate_sha256)
    require(proof.model_dump() == a["evidence"], "Different verification evidence")
    return candidate


def check_artifact(artifact, target, artifact_sha256, candidate_sha256):
    require(
        artifact.is_file() and not artifact.is_symlink() and artifact.stat().st_size <= 2**20,
        "Invalid artifact",
    )
    raw = artifact.read_bytes()
    require(sha256(raw).hexdigest() == artifact_sha256, "Artifact changed")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        require(
            sorted(z.namelist()) == sorted([str(target), "evidence.json"])
            and all(
                i.file_size <= 2**20 and not stat.S_ISLNK(i.external_attr >> 16)
                for i in z.infolist()
            ),
            "Unexpected artifact entries",
        )
        candidate = z.read(str(target))
        proof = Evidence.model_validate_json(z.read("evidence.json"))
    require(proof.artifact_sha256 is None, "Invalid proof")
    proof.artifact_sha256 = artifact_sha256
    require(
        sha256(candidate).hexdigest() == candidate_sha256 == proof.candidate_sha256
        and proof.added_lines == len(candidate.decode().splitlines())
        and proof.verdict() == "verified",
        "Candidate or validation mismatch",
    )
    return proof, candidate


def description(p, task):
    a = task["attempts"][-1]
    ev = a["evidence"]
    approved = task["approval"]["evidence"]["native"]["hashes"]
    deps = ", ".join(f"`{sid}`" for sid in approved)
    return (
        f"Scenario #{p.scenario_id} v{p.version} ({task['request']['kind']}) · generation #{p.generation_id}\n\n"
        f"Reused symbols: {deps}\n\nDiff: +{ev['added_lines']} `{p.path}` "
        f"([files](https://github.com/{p.repo}/compare/{p.baseline}...{p.head_branch}))\n\n"
        f"SHA256: `{p.candidate_sha256}`\n\nCollected 1, passed 3/3, regression passed, "
        f"counterexample detected, {ev['registered_count']} resources cleaned. "
        f"[Verification report]({a['report_url']})\n\nManual review and merge required."
    )


class Github:
    def __init__(self, client, p):
        self.client = client
        self.p = p

    def call(self, path, body=None, *, optional=False, **params):
        r = self.client.request(
            "GET" if body is None else "POST",
            f"https://api.github.com/repos/{self.p.repo}{path}",
            json=body,
            params=params,
        )
        if optional and r.status_code == 404:
            return None
        return r.raise_for_status().json()

    def check_source(self, source):
        p = self.p
        repo = self.call("")
        require(
            str(repo["id"]) == p.github_id
            and repo["full_name"] == p.repo
            and repo["default_branch"] == p.branch,
            "Wrong repository",
        )
        run = self.call(f"/actions/runs/{source.run_id}/attempts/{source.attempt}")
        require(
            str(run["repository"]["id"]) == str(run["head_repository"]["id"]) == p.github_id
            and run["event"] == source.event
            and run["head_branch"] == p.branch
            and run["head_sha"] == source.commit_sha
            and run["path"] == p.workflow
            and run["run_number"] == source.run_number
            and run["run_attempt"] == source.attempt,
            "Untrusted workflow",
        )

    def matches(self, head):
        p = self.p
        commit = self.call(f"/commits/{head}")
        files = commit["files"]
        if (
            [x["sha"] for x in commit["parents"]] != [p.baseline]
            or len(files) != 1
            or files[0]["filename"] != p.path
            or files[0]["status"] != ("modified" if isinstance(p, RepairPublication) else "added")
        ):
            return False
        tree = self.call(f"/git/trees/{commit['commit']['tree']['sha']}", recursive="1")
        require(not tree["truncated"], "Incomplete tree")
        if not any(
            x["path"] == p.path
            and x["mode"] == "100644"
            and x["sha"] == files[0]["sha"]
            and x["size"] <= 2**20
            for x in tree["tree"]
        ):
            return False
        blob = self.call(f"/git/blobs/{files[0]['sha']}")
        return sha256(base64.b64decode(blob["content"])).hexdigest() == p.candidate_sha256

    def create_branch(self, content):
        p = self.p
        parent = self.call(f"/git/commits/{p.baseline}")
        tree = self.call(
            "/git/trees",
            {
                "base_tree": parent["tree"]["sha"],
                "tree": [
                    {
                        "path": p.path,
                        "mode": "100644",
                        "type": "blob",
                        "content": content.decode(),
                    }
                ],
            },
        )
        commit = self.call(
            "/git/commits",
            {
                "message": f"Repair #{p.repair_id}"
                if isinstance(p, RepairPublication)
                else f"Test scenario {p.scenario_id}",
                "tree": tree["sha"],
                "parents": [p.baseline],
            },
        )
        require(self.matches(commit["sha"]), "Unexpected commit")
        self.call("/git/refs", {"ref": f"refs/heads/{p.head_branch}", "sha": commit["sha"]})
        return commit["sha"]

    def pull(self, task, content=None):
        p = self.p
        if p.events:
            return self.call(f"/pulls/{p.events[-1].number}")
        pulls = self.call("/pulls", state="all", head=p.repo.split("/")[0] + ":" + p.head_branch)
        require(len(pulls) <= 1, "Ambiguous pull request")
        ref = self.call(f"/git/ref/heads/{p.head_branch}", optional=True)
        if pulls:
            pr = self.call(f"/pulls/{pulls[0]['number']}")
            require(
                (not ref and pr["state"] == "closed")
                or (ref and ref["object"]["sha"] == pr["head"]["sha"]),
                "Remote ref differs",
            )
            return pr
        require(content is not None, "No existing PR")
        require(
            self.call(f"/git/ref/heads/{p.branch}")["object"]["sha"] == p.baseline,
            "Default branch changed",
        )
        if ref:
            require(self.matches(ref["object"]["sha"]), "Remote branch differs")
        else:
            self.create_branch(content)
        require(
            self.call(f"/git/ref/heads/{p.branch}")["object"]["sha"] == p.baseline,
            "Default branch changed",
        )
        remote = self.call(f"/git/ref/heads/{p.head_branch}")
        require(self.matches(remote["object"]["sha"]), "Remote branch changed")
        return self.call(
            "/pulls",
            {
                "base": p.branch,
                "head": p.head_branch,
                "draft": True,
                "title": f"Repair #{p.repair_id}"
                if isinstance(p, RepairPublication)
                else f"Test scenario #{p.scenario_id} v{p.version}",
                "body": f"Verified change to {p.path}, {len(p.callers)} regression tests. Manual review required."
                if isinstance(p, RepairPublication)
                else description(p, task),
            },
        )

    def observe(self, source, pr, group=None):
        p = self.p
        head = pr["head"]
        require(
            str(head["repo"]["id"]) == str(pr["base"]["repo"]["id"]) == p.github_id
            and head["ref"] == p.head_branch
            and pr["base"]["ref"] == p.branch
            and (not p.events or pr["number"] == p.events[-1].number),
            "Wrong PR",
        )
        merge = None
        relation = None
        if not self.matches(head["sha"]) or (p.events and p.events[0].head_sha != head["sha"]):
            require(p.events and not group, "Remote differs")
            state = "changed"
        elif pr["merged"]:
            merge = pr["merge_commit_sha"]
            merged = self.call(f"/contents/{p.path}", ref=merge)
            require(
                merged["type"] == "file"
                and merged["encoding"] == "base64"
                and sha256(base64.b64decode(merged["content"])).hexdigest() == p.candidate_sha256,
                "Merged candidate differs",
            )
            state = "merged"
            if group:
                require(
                    source.event == "push" and source.action == "observe",
                    "Regular push required",
                )
                relation = self.call(f"/compare/{merge}...{source.commit_sha}")["status"]
                require(relation in ("identical", "ahead"), "Not a descendant")
        elif pr["state"] == "closed":
            state = "closed"
        else:
            state = "draft" if pr["draft"] else "review"
            reviews = self.call(f"/pulls/{pr['number']}/reviews", per_page=100)
            require(len(reviews) < 100, "Incomplete reviews")
            decisions = {}
            for review in reviews:
                if review["state"] in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED"):
                    decisions[review["user"]["id"]] = review["state"]
            if "CHANGES_REQUESTED" in decisions.values():
                state = "rejected"
        require(not group or merge, "Not merged")
        return PullEvent(
            **source.model_dump(),
            number=pr["number"],
            head_branch=p.head_branch,
            head_sha=head["sha"],
            candidate_sha256=p.candidate_sha256,
            state=state,
            merge_sha=merge,
            ancestry=relation,
            group_id=group,
            full_regression=bool(group),
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("repository", type=int)
    parser.add_argument("generation", type=int)
    parser.add_argument("--repair", action="store_true")
    parser.add_argument("--checkout", type=Path, default=Path.cwd())
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--no-pr", type=Path)
    mode.add_argument("--publish", type=Path)
    mode.add_argument("--observe", action="store_true")
    parser.add_argument("--full-regression-group", type=int)
    args = parser.parse_args()
    env = os.environ
    require(args.observe or not args.full_regression_group, "Observe regression separately")
    meta = github_payload(args.checkout, scan(args.checkout))
    source = PublicationSource(
        **meta.model_dump(exclude={"description"}),
        run_id=int(env["GITHUB_RUN_ID"]),
        action="observe" if args.observe else "publish",
    )
    kind = "repairs" if args.repair else "generations"
    route = f"repositories/{args.repository}/{kind}/{args.generation}/publication"
    task = api("POST", route + "/claim", json=source.model_dump())
    p = (
        RepairPublication.model_validate(task)
        if args.repair
        else Publication.model_validate(task["publication"])
    )
    require(
        (
            p.project_id,
            p.repository_id,
            p.repair_id if args.repair else p.generation_id,
            p.repo,
            p.github_id,
            p.branch,
            p.workflow,
        )
        == (
            int(env["AITP_PROJECT_ID"]),
            args.repository,
            args.generation,
            env["GITHUB_REPOSITORY"],
            source.github_id,
            source.branch,
            source.workflow,
        ),
        "Wrong binding",
    )
    content = None
    if not args.observe:
        require(source.commit_sha == p.baseline and not p.events, "Stale checkout")
        target = args.checkout / p.path
        require(
            (target.is_file() if args.repair else not target.exists())
            and not target.is_symlink()
            and target.parent.is_dir()
            and target.resolve() == args.checkout.resolve() / p.path,
            "Unsafe destination",
        )
        if args.repair:
            file = args.no_pr or args.publish
            require(
                file.is_file() and not file.is_symlink() and file.stat().st_size <= 2**20,
                "Unsafe repair artifact",
            )
            content = file.read_bytes()
            require(
                sha256(content).hexdigest() == p.candidate_sha256
                and content != target.read_bytes(),
                "Different repair",
            )
        else:
            content = verified(task, args.no_pr or args.publish)
        if args.no_pr:
            print("Verified", p.candidate_sha256)
            return
    with httpx.Client(
        headers={"Authorization": "Bearer " + env["GITHUB_TOKEN"]},
        trust_env=False,
        timeout=30,
    ) as client:
        github = Github(client, p)
        github.check_source(source)
        event = github.observe(source, github.pull(task, content), args.full_regression_group)
        result = api("POST", route + "/events", json=event.model_dump())
        print(result["status"], result["pr_url"])
        if event.merge_sha and not event.group_id and env.get("GITHUB_OUTPUT"):
            with open(env["GITHUB_OUTPUT"], "a") as out:
                print("sync_required=true", file=out)


if __name__ == "__main__":
    main()
