from collections import defaultdict
from pathlib import PurePosixPath

from aitp_protocol.publication import RepairPublication
from aitp_protocol.snapshot import digest
from app.api.v1.projects import active_repository
from app.api.v1.repositories import view
from app.models import BuildGroup, RunResult, TestRun
from app.models.git import Batch, Snapshot
from app.services.impact import callers
from fastapi import HTTPException
from sqlalchemy import select


async def scope(db, build, row):
    group = await db.get(BuildGroup, build.group_id)
    repo = await active_repository(db, build.project_id, group.repository_id)
    meta = row.external_meta
    snap = await db.scalar(
        select(Snapshot).filter_by(
            repository_id=repo.id,
            root=meta["root"],
            workflow=repo.workflow,
            branch=repo.default_branch,
            commit_sha=build.commit_sha,
            pr_number=0,
            status="published",
            framework="playwright",
        )
    )
    cfg = next((x for x in view(repo).roots if x.root == meta["root"]), None)
    if (
        not snap
        or snap.issues
        or not cfg
        or cfg.cleanup == "unknown"
        or cfg.framework != "playwright"
        or (group.finalized_at and any(group.conclusion.values()))
        or build.pr_number
        or build.branch != repo.default_branch
        or repo.full_name != build.repo
        or not group.finalized_at
    ):
        return {"blocked": "missing_snapshot_or_cleanup"}
    items = {
        x["key"]: x
        for batch in await db.scalars(select(Batch).filter_by(snapshot_id=snap.id))
        for x in batch.items
    }
    tests = {k: x for k, x in items.items() if x["kind"] == "test"}
    target = next(
        (k for k in tests if f"{snap.id}-{k}" == meta.get("git_test", {}).get("sid")), None
    )
    if (
        not target
        or any(x["unresolved"] for x in items.values())
        or any(not t["instances"] or t["needs_review"] for t in tests.values())
    ):
        return {"blocked": "unresolved_or_uncollected"}
    original = {
        x.get("instance")
        for x in await db.scalars(
            select(RunResult.external_meta)
            .join(TestRun, TestRun.id == RunResult.run_id)
            .where(TestRun.ci_build_id == build.id)
        )
    }
    owners_by_key = defaultdict(list)
    locations = defaultdict(int)
    for k, v in items.items():
        if v["kind"] in ("method", "test"):
            for dep in v["dependencies"]:
                owners_by_key[dep].append(k)
        if v["kind"] == "locator":
            locations[v["path"], v["line"]] += 1
    candidates = []
    for key, x in items.items():
        if (
            x["kind"] != "locator"
            or not x["path"].endswith(".ts")
            or locations[x["path"], x["line"]] != 1
        ):
            continue
        owners = owners_by_key[key]
        if len(owners) != 1:
            continue
        owner = items[owners[0]]
        direct = owners[0] == target
        if not direct and (
            owner["kind"] != "method"
            or not any(PurePosixPath(x["path"]).is_relative_to(h) for h in cfg.helper_paths)
        ):
            continue
        if not direct and owners[0] not in tests[target]["dependencies"]:
            continue
        reached = callers(items, {key: "locator"})
        files = {v["path"] for k, v in tests.items() if k in reached}
        required = [v for v in tests.values() if v["path"] in files]
        instances = sorted(i for t in required for i in t["instances"])
        if len(set(instances)) != len(instances) or not set(instances) <= original:
            continue
        candidates.append(
            dict(
                symbol=f"{snap.id}-{key}",
                path=x["path"],
                line=x["line"],
                fingerprint=x["content_hash"],
                method=None if direct else owner["name"],
                callers=sorted(t["test_id"] for t in required),
                files=sorted(files),
                instances=instances,
            )
        )
    if not candidates:
        return {"blocked": "no_unique_action_or_missing_callers"}
    return dict(
        repository_id=repo.id,
        root=cfg.root,
        workdir=cfg.workdir,
        cleanup=cfg.cleanup,
        test_path=tests[target]["path"],
        name=tests[target]["name"],
        test_id=tests[target]["test_id"],
        actions=candidates,
    )


async def validate(db, build, row, op):
    data = await scope(db, build, row)
    matches = [
        x
        for x in data.pop("actions", [])
        if (x["path"], x["line"], x["fingerprint"], x["symbol"])
        == (op.file, op.line, op.fingerprint, op.symbol)
    ]
    if len(matches) != 1:
        raise HTTPException(422, "Unknown scoped action or incomplete original coverage")
    return {**data, **matches[0]}


def publication(repo, build, item):
    s = item.evidence["scope"]
    sha = item.verify["candidate_sha256"]
    return RepairPublication(
        project_id=repo.project_id,
        repository_id=repo.id,
        github_id=repo.github_id,
        repo=repo.full_name,
        workflow=repo.workflow,
        branch=repo.default_branch,
        repair_id=item.id,
        baseline=build.commit_sha,
        candidate_sha256=sha,
        artifact_sha256=sha,
        approval_digest=digest(str(item.result_id)),
        evidence_digest=item.verify["cleanup_sha256"],
        head_branch=f"aitp/repair/{build.id}",
        root=s["root"],
        workdir=s["workdir"],
        path=s["path"],
        test_path=s["test_path"],
        test_id=s["test_id"],
        name=s["name"],
        callers=s["callers"],
    )
