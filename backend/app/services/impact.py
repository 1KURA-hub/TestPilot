"""Reverse dependency closure within one immutable Git snapshot."""

from collections import defaultdict, deque

from aitp_protocol.inspection import Closed
from aitp_protocol.snapshot import Hash


class Selected(Closed):
    test_id: Hash
    sid: str
    path: str
    name: str
    line: int
    instances: list[str]
    reasons: list[str]


class Impact(Closed):
    root: str
    framework: str
    baseline: str | None
    commit_sha: str
    full: bool
    reasons: list[str]
    changes: list[str]
    candidates: list[str]
    tests: list[Selected]


def callers(items, seeds):
    reverse = defaultdict(list)
    for key, item in items.items():
        for dep in item["dependencies"]:
            reverse[dep].append(key)
    found = dict(seeds)
    queue = deque(seeds)
    while queue:
        dep = queue.popleft()
        for key in reverse[dep]:
            if key not in found:
                found[key] = f"dependency:{items[dep]['name']} → {found[dep]}"[:600]
                queue.append(key)
    return found


def select_tests(snap, items, previous, notes, baseline, extra, stale):
    reasons = []
    diff = snap.changes or {}
    paths = diff.get("paths", [])
    if not baseline or previous is None:
        reasons.append("missing_baseline")
    if not paths or baseline != diff.get("baseline"):
        reasons.append("missing_diff")
        paths = []
    if stale or snap.issues:
        reasons.append("stale_graph")
    if any(x["unresolved"] or x.get("needs_review") for x in items.values()):
        reasons.append("dynamic_dependency")
    if previous and previous.keys() - items.keys():
        reasons.append("removed_symbol")
    by_path = defaultdict(dict)
    for key, x in items.items():
        by_path[x["path"]][key] = "git:" + x["path"]
    # Explicit human business references are scoped to this snapshot.
    for note in notes:
        key = note.sid.partition("-")[2]
        if key in items:
            for word in note.content.split():
                if word.startswith("git:"):
                    by_path[word[4:]][key] = f"note:{note.id} {word}"
    candidates = []
    hits = defaultdict(list)
    for path in paths:
        reached = callers(items, by_path[path]) if path in by_path else {}
        tests = [k for k in reached if items[k]["kind"] == "test"]
        if not tests:
            candidates.append(path)
        for k in tests:
            hits[k].append(reached[k])
    if candidates:
        reasons.append("unmapped_change")
    tests = []
    for key, item in items.items():
        if item["kind"] != "test":
            continue
        why = hits[key] + reasons
        if item["test_id"] in extra:
            why.append("manual")
        if why:
            tests.append(
                Selected(
                    sid=f"{snap.id}-{key}",
                    reasons=why,
                    **{f: item[f] for f in ("name", "line", "path", "instances", "test_id")},
                )
            )
    return Impact(
        root=snap.root,
        framework=snap.framework,
        baseline=baseline,
        commit_sha=snap.commit_sha,
        full=bool(reasons),
        reasons=reasons,
        changes=paths,
        candidates=candidates,
        tests=tests,
    )
