from urllib.parse import quote

from aitp_protocol.publication import (
    Publication,
    PullEvent,
    Regression,
    RepairPublication,
)
from aitp_protocol.snapshot import digest
from app.models import Build, BuildGroup, RunResult, TestRun
from app.models.git import Snapshot
from fastapi import HTTPException
from sqlalchemy import func, select, text


async def reconcile(db, p: Publication, event: PullEvent, framework):
    group = await db.scalar(
        select(BuildGroup).filter_by(
            id=event.group_id,
            project_id=p.project_id,
            repository_id=p.repository_id,
            repo=p.repo,
            branch=p.branch,
            pr_number=None,
            commit_sha=event.commit_sha,
            external_run_id=str(event.run_id),
            attempt=event.attempt,
        )
    )
    if (
        not group
        or not group.finalized_at
        or any(group.conclusion.values())
        or not any(j["root"] == p.root for j in group.expected)
    ):
        raise HTTPException(409, "Expected finalized default branch regression")
    jobs = await db.scalar(select(func.count(Build.id)).filter_by(group_id=group.id))
    if jobs != len(group.expected):
        raise HTTPException(409, "Incomplete regression")
    snap = await db.scalar(
        select(Snapshot).filter_by(
            repository_id=p.repository_id,
            branch=p.branch,
            workflow=p.workflow,
            root=p.root,
            framework=framework,
            commit_sha=event.commit_sha,
            pr_number=0,
            status="published",
            run_number=event.run_number,
            attempt=event.attempt,
        )
    )
    if not snap or snap.issues:
        raise HTTPException(409, "Complete default branch sync required")
    # A selective job can still have a successful exit code. Require reported
    # coverage of the complete collection for this root, across all shards.
    expected = await db.execute(
        text("""SELECT x->>'key', jsonb_array_length(x->'instances')
        FROM git_batches, jsonb_array_elements(items) x
        WHERE snapshot_id=:sid AND x->>'kind'='test' AND jsonb_array_length(x->'instances')>0"""),
        {"sid": snap.id},
    )
    counts = {f"{snap.id}-{k}": n for k, n in expected}
    identity = RunResult.external_meta["git_test"]["sid"].astext
    results = (
        select(RunResult)
        .join(TestRun, TestRun.id == RunResult.run_id)
        .join(Build, Build.id == TestRun.ci_build_id)
        .where(Build.group_id == group.id, RunResult.external_meta["root"].astext == p.root)
    )
    actual = dict(
        (
            await db.execute(
                results.with_only_columns(identity, func.count(RunResult.id)).group_by(identity)
            )
        ).all()
    )
    if any(actual.get(sid, 0) < n for sid, n in counts.items()):
        raise HTTPException(409, "Partial regression coverage")
    path = p.path
    if isinstance(p, RepairPublication):
        path = p.test_path
        executed = set(
            await db.scalars(
                results.with_only_columns(
                    RunResult.external_meta["git_test"]["test_id"].astext
                ).where(
                    RunResult.status.in_(["passed", "failed"]), RunResult.quarantined.is_(False)
                )
            )
        )
        if set(p.callers) - executed:
            raise HTTPException(409, "Missing repair callers")
    key = digest(f"{path}\0test\0{p.name}")
    item = await db.scalar(
        text("""SELECT x FROM git_batches, jsonb_array_elements(items) x
        WHERE snapshot_id=:sid AND x->>'key'=:key"""),
        {"sid": snap.id, "key": key},
    )
    reg = Regression(group_id=group.id, commit_sha=group.commit_sha, outcome="missing")
    p.regressions.append(reg)
    if not item or (p.test_id and item["test_id"] != p.test_id):
        if p.test_id:
            p.status = "removed"
        return
    p.sid, p.test_id = f"{snap.id}-{key}", item["test_id"]
    p.source_url = (
        f"https://github.com/{p.repo}/blob/{snap.commit_sha}/{quote(path)}#L{item['line']}"
    )
    reg.outcome = "uncollected"
    if not item["collected"]:
        raise HTTPException(409, "Collection manifest required")
    if not item["instances"]:
        if p.status == "admitted":
            p.status = "removed"
        return
    stmt = results.where(
        identity == p.sid, RunResult.external_meta["git_test"]["test_id"].astext == p.test_id
    ).order_by(RunResult.id)
    for row in await db.scalars(stmt):
        meta = row.external_meta
        if (
            row.quarantined
            or meta.get("failure_phase") in ("setup", "unknown")
            or any(t["status"] == "interrupted" for t in meta["attempts"])
        ):
            continue
        if framework == "playwright" and (
            meta.get("expected") != "passed"
            or meta["title_path"][-1]
            != (p.name.split(" / ")[-1] if isinstance(p, RepairPublication) else p.name)
            or meta["instance"] not in item["instances"]
        ):
            continue
        if row.status == "skipped":
            if reg.outcome == "uncollected":
                reg.outcome = "skipped"
            continue
        reg.run_id, reg.result_id = row.run_id, row.id
        p.status = "admitted"
        reg.outcome = "passed" if row.status == "passed" else "failed"
        if reg.outcome == "failed":
            break


async def record(db, p: Publication, e: PullEvent, framework):
    if (
        e.head_branch != p.head_branch
        or e.candidate_sha256 != p.candidate_sha256
        or e.head_sha in ("0" * 40, p.baseline)
        or e.commit_sha == "0" * 40
    ):
        raise HTTPException(409, "Different publication")
    if p.events:
        last = p.events[-1]
        if last == e:
            return
        if (
            e.number != last.number
            or (e.run_number, e.attempt, int(bool(e.group_id)))
            <= (last.run_number, last.attempt, int(bool(last.group_id)))
            or ((last.run_number == e.run_number) != (e.run_id == last.run_id))
            or (
                last.run_number == e.run_number
                and (last.commit_sha, last.event) != (e.commit_sha, e.event)
            )
            or (last.head_sha != e.head_sha and e.state != "changed")
            or last.state == "changed"
            or (p.merge_sha and p.merge_sha != e.merge_sha)
        ):
            raise HTTPException(409, "Stale or conflicting PR observation")
    if (e.state == "merged") != bool(e.merge_sha) or e.merge_sha in (
        "0" * 40,
        p.baseline,
    ):
        raise HTTPException(409, "Invalid merge commit")
    if e.group_id:
        if (
            not e.merge_sha
            or e.action != "observe"
            or e.event != "push"
            or not e.full_regression
            or e.ancestry != ("identical" if e.merge_sha == e.commit_sha else "ahead")
        ):
            raise HTTPException(409, "Missing regular regression or ancestry proof")
    elif e.ancestry or e.full_regression:
        raise HTTPException(409, "Missing build group")
    if not p.merge_sha:
        p.status = e.state
    p.pr_url = f"https://github.com/{p.repo}/pull/{e.number}"
    p.merge_sha = e.merge_sha
    if e.group_id:
        await reconcile(db, p, e, framework)
    p.events.append(e)
