"""Resolve frozen workflow slots and reduce attempts before V3 analysis."""

import json
from collections import defaultdict
from pathlib import PurePosixPath
from urllib.parse import quote

from aitp_protocol.builds import ExpectedJob, allure_name
from aitp_protocol.snapshot import digest
from app.api.v1.projects import active_repository
from app.models import Build, BuildGroup, RunResult
from app.models.git import Snapshot
from app.services.analysis import fingerprint
from fastapi import HTTPException
from sqlalchemy import select, text


async def slot(db, pid, meta, job, build):
    group = await db.scalar(select(BuildGroup).filter_by(id=job.group_id, project_id=pid))
    if not group:
        raise HTTPException(404, "Unknown build group")
    await active_repository(db, pid, group.repository_id, lock=True)
    if any(getattr(group, k) != v for k, v in meta.model_dump(exclude={"environment"}).items()):
        raise HTTPException(409, "Workflow attempt metadata conflict")
    expected = [ExpectedJob.model_validate(x) for x in group.expected]
    spec = next((x for x in expected if x.key == job.key), None)
    if not spec or spec.format != job.format:
        raise HTTPException(409, "Unexpected job or non-primary report source")
    if not build:
        build = await db.scalar(select(Build).filter_by(group_id=group.id, job_key=job.key))
    if group.finalized_at and not build:
        raise HTTPException(409, "Workflow already finalized")
    return group, spec, build


def allure_outcome(trials):
    last = trials[-1]
    # A retry cannot erase a failed cleanup from an earlier attempt.
    for phase in ("afters", "befores"):
        for trial in trials if phase == "afters" else [last]:
            for step in getattr(trial, phase):
                if step.status not in ("passed", "skipped"):
                    return (
                        "error",
                        "unknown",
                        "teardown" if phase == "afters" else "setup",
                        step.error or step.name,
                    )
    if last.status == "passed":
        return "passed", "flaky" if len(trials) > 1 else "passed", None, ""
    if last.status == "skipped" and all(t.status == "skipped" for t in trials):
        return "skipped", "skipped", None, ""
    if last.status == "failed":
        return "failed", "code_bug", "test", last.error
    return "error", "unknown", "environment" if last.status == "broken" else "unknown", last.error


def parse_allure(data):
    instances = defaultdict(list)
    for item in data.attempts:
        instances[(item.full_name, item.identity)].append(item)
    if len(instances) > 2000 or any(len(v) > 20 for v in instances.values()):
        raise HTTPException(422, "Too many tests or retries")
    rows = []
    for (name, identity), trials in instances.items():
        trials.sort(key=lambda t: t.start)
        status, category, phase, error = allure_outcome(trials)
        row = RunResult(
            test_key=digest(name + "\0" + identity),
            status=status,
            duration_ms=sum(t.duration for t in trials),
            retry_count=len(trials) - 1,
            error_message=error or None,
            error_type="assertion" if phase == "test" else phase,
            http_trace=[],
            artifacts={},
            triage={"category": category, "repairable": False},
            external_meta={
                "title": trials[-1].name or name,
                "full_name": name,
                "failure_phase": phase,
                "attempts": [t.model_dump(exclude={"identity"}) for t in trials],
            },
        )
        row.fingerprint = fingerprint(row)
        rows.append(row)
    return rows


async def enrich(db, group, spec, environment, rows, isolated):
    # Scope Flaky history to this binding and configuration; shard placement can change.
    scope = [group.repository_id, spec.root, spec.job, spec.matrix, environment, spec.format]
    for row in rows:
        row.test_key = "ext:" + digest(json.dumps([scope, row.test_key], sort_keys=True))
        row.quarantined = row.test_key in isolated
        if row.quarantined:
            row.triage["repairable"] = False
        row.external_meta.update(format=spec.format, root=spec.root)
    snap = await db.scalar(
        select(Snapshot)
        .filter_by(
            repository_id=group.repository_id,
            root=spec.root,
            commit_sha=group.commit_sha,
            pr_number=group.pr_number or 0,
            branch=group.branch,
            framework="pytest" if spec.format == "allure" else "playwright",
        )
        .where(Snapshot.status.in_(("archived", "published")))
        .order_by(Snapshot.run_number.desc(), Snapshot.attempt.desc())
        .limit(1)
    )
    if not snap:
        return
    definitions = defaultdict(list)
    query = text("""SELECT x->>'path',x->>'name',x->>'key',x->>'test_id',x->>'line',x->'instances'
        FROM git_batches CROSS JOIN LATERAL jsonb_array_elements(items) x
        WHERE snapshot_id=:sid AND x->>'kind'='test'""")
    for path, name, key, tid, line, instances in await db.execute(query, {"sid": snap.id}):
        link = {
            "test_id": tid,
            "sid": f"{snap.id}-{key}",
            "repository_id": group.repository_id,
            "source_url": f"https://github.com/{group.repo}/blob/{group.commit_sha}/{quote(path)}#L{line}",
        }
        if snap.framework == "pytest":
            module = PurePosixPath(path).relative_to(spec.root).with_suffix("")
            definitions[allure_name(".".join(module.parts) + "." + name)].append(link)
        else:
            for instance in instances:
                definitions[instance].append(link)
    for row in rows:
        info = row.external_meta
        key = (
            info["full_name"].replace("#", ".")
            if snap.framework == "pytest"
            else info.get("instance")
        )
        matches = definitions.get(key, [])
        if len(matches) == 1:
            info["git_test"] = matches[0]


def reasons_for(rows, counts, global_errors, exit_code):
    reasons = []
    if global_errors:
        reasons.append("runner_failed")
    if exit_code:
        reasons.append("nonzero_exit")
    if not rows:
        reasons.append("empty_report")
    elif counts["skipped"] == len(rows):
        reasons.append("all_skipped")
    if counts["failed"] > counts["quarantined_failed"]:
        reasons.append("test_failed")
    if counts["error"]:
        reasons.append("execution_error")
    if counts.get("teardown_failed"):
        reasons.append("teardown_failed")
    if any(t["status"] == "interrupted" for row in rows for t in row.external_meta["attempts"]):
        reasons.append("interrupted")
    return reasons
