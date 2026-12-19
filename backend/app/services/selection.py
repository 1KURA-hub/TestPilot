"""Project-scoped regression selection. No model calls, including on cache misses."""

from decimal import Decimal
from hashlib import sha256
from math import ceil, hypot

from app.models import (
    ApiSpec,
    KBChunk,
    Project,
    RunResult,
    Selection,
    TestCase,
    TestRun,
)
from app.schemas.platform import Reason, SelectionItem
from app.services import contract_diff, rag, specs
from app.services.cases import references
from app.services.llm_gateway import canonical
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert


async def owned(db, model, item_id, pid):
    row = await db.get(model, item_id)
    if not row:
        raise HTTPException(404, "Unknown " + model.__tablename__)
    if row.project_id != pid:
        raise HTTPException(403, "Project access denied")
    return row


async def snapshot(db, pid):
    # A live selection stores the contract only. Importing into the KB is a separate, metered action.
    raw = await specs.live(await db.get(Project, pid))
    digest = sha256(canonical(raw).encode()).hexdigest()
    stmt = (
        insert(ApiSpec)
        .values(
            project_id=pid,
            source="target_live",
            version=raw["info"]["version"],
            content_hash=digest,
            raw=raw,
            fields_flat=specs.flatten(raw),
        )
        .on_conflict_do_nothing(index_elements=["project_id", "content_hash"])
    )
    await db.execute(stmt)
    return await db.scalar(select(ApiSpec).filter_by(project_id=pid, content_hash=digest))


async def history(db, pid):
    rank = (
        func.row_number()
        .over(partition_by=RunResult.case_id, order_by=(RunResult.created_at.desc(), RunResult.id.desc()))
        .label("rank")
    )
    recent = (
        select(RunResult.case_id, RunResult.status, rank)
        .join(TestRun)
        .where(TestRun.project_id == pid)
        .subquery()
    )
    failed = func.count().filter(recent.c.status.in_(["failed", "error"]))
    rows = await db.execute(
        select(recent.c.case_id, failed, func.count()).where(recent.c.rank <= 10).group_by(recent.c.case_id)
    )
    return {cid: (bad, total) for cid, bad, total in rows}


async def defects(db, pid, changes, summary):
    if not changes:
        return {}
    terms = sorted({word for c in changes for word in (c.endpoint, c.path, c.rename_of) if word})
    vector = rag.lexical(" ".join([*terms, summary]))
    eligible = (KBChunk.project_id == pid, KBChunk.doc_type.in_(["defect", "insight"]))
    if await rag.offline(db, pid):
        distance = KBChunk.embedding.cosine_distance(vector)
        # Exact search within this tenant avoids dropping candidates during HNSW post-filtering.
        rows = await db.execute(
            select(KBChunk.id, distance).where(*eligible).order_by(distance + 0.0, KBChunk.id).limit(5)
        )
        return {cid: max(0.0, 1 - d) for cid, d in rows}
    # Dense projects have no free embedding for arbitrary change summaries.
    # Project both the query and local text into the same character feature space.
    norm = hypot(*vector)
    matches = []
    stream = await db.stream(select(KBChunk.id, KBChunk.content).where(*eligible))
    async for cid, content in stream:
        other = rag.lexical(content)
        score = sum(x * y for x, y in zip(vector, other)) / (norm * hypot(*other))
        matches.append((score, cid))
    return {cid: s for s, cid in sorted(matches, key=lambda x: (-x[0], x[1]))[:5]}


def missing_required(case, change):
    """A request missing a new required key directly conflicts with its success/business assertion."""
    if change.loc != "req" or not change.required or change.path.count(".") != 1:
        return False
    key = change.path.removeprefix("$.")
    for step in case.steps:
        if "request" not in step or change.endpoint not in references([step])[0]:
            continue
        body = step["request"].get("json")
        if not isinstance(body, dict) or key in body:
            continue
        statuses = [a["eq"] for a in step["assert"] if a["type"] == "status"]
        # Authentication failures precede validation, and validation failures already expect rejection.
        if statuses and not any(s in (401, 403, 422) for s in statuses):
            return True
    return False


def impact(case, changes):
    best = 0.0
    details = []
    for c in changes:
        if c.endpoint not in case.endpoint_refs:
            continue
        description = f"{c.endpoint} {c.loc} {c.path}"
        hit = c.path in case.field_refs or (c.rename_of and c.rename_of in case.field_refs)
        if c.kind == "added" and not c.required:
            candidate = (0.2, f"新增可选字段 {description}")
        elif c.kind == "added" and missing_required(case, c):
            candidate = (1.0, f"请求缺少新增必填字段 {description}")
        elif hit:
            detail = f"{c.rename_of} → {c.path}" if c.kind == "rename" else f"{c.kind} {c.path}"
            candidate = (1.0, f"命中 {c.endpoint} {c.loc} {detail}")
        else:
            candidate = (0.5, f"同接口变更 {description}")
        score, detail = candidate
        if score > best:
            best, details = score, [detail]
        elif score == best:
            details.append(detail)
    return best, "；".join(details) or "接口未变更"


def rank_cases(cases, changes, hits, history_by_case, ratio):
    ranked = []
    for case in cases:
        value, detail = impact(case, changes)
        cited = sorted({c["chunk_id"] for c in case.citations} & hits.keys())
        similarity = max(hits.values(), default=0.0) if value or cited else 0.0
        affinity = min(1.0, similarity + (0.3 if cited else 0.0))
        bad, total = history_by_case.get(case.id, (0, 0))
        factors = [
            ("impact", detail, 0.5 * value),
            (
                "defect",
                f"缺陷相似度 {similarity:.4f}，"
                + (f"引用 {cited} 加 0.3，上限 1" if cited else "无引用加分"),
                0.25 * affinity,
            ),
            ("history", f"最近 {total} 条结果中失败 {bad} 条", 0.15 * bad / max(total, 1)),
            ("priority", f"P{case.priority}", 0.1 * (1 - case.priority / 4)),
        ]
        reasons = [Reason(factor=f, detail=d, weight=round(w, 8)) for f, d, w in factors]
        score = round(sum(r.weight for r in reasons), 8)
        ranked.append(
            (case.priority, SelectionItem(case_id=case.id, score=score, selected=False, reasons=reasons))
        )
    ranked.sort(key=lambda pair: (-pair[1].score, pair[1].case_id))
    budget = ceil(len(cases) * Decimal(str(ratio)))
    remaining = budget - sum(priority == 0 for priority, _ in ranked)
    for priority, item in ranked:
        if priority == 0:
            item.selected = True
            decision = "P0 冒烟必选"
        elif item.score < 0.3:
            decision = "综合得分低于 0.3"
        elif remaining <= 0:
            decision = f"预算 {budget} 条已用完"
        else:
            item.selected = True
            remaining -= 1
            decision = f"按得分入选，预算 {budget} 条"
        item.reasons.append(Reason(factor="decision", detail=decision, weight=0))
    return [item for _, item in ranked]


async def create(db, pid, body):
    base = await owned(db, ApiSpec, body.base_spec_id, pid)
    head = (
        await snapshot(db, pid) if body.head == "target_live" else await owned(db, ApiSpec, body.head, pid)
    )
    diff = contract_diff.diff(base, head)
    cases = list(await db.scalars(select(TestCase).filter_by(project_id=pid, status="active")))
    hits = await defects(db, pid, diff.changes, body.change_summary)
    items = rank_cases(cases, diff.changes, hits, await history(db, pid), body.budget_ratio)
    selected = sum(i.selected for i in items)
    row = Selection(
        project_id=pid,
        base_spec_id=base.id,
        head_spec_id=head.id,
        change_summary=body.change_summary,
        contract_diff=diff.model_dump(),
        items=[i.model_dump() for i in items],
        total_count=len(items),
        selected_count=selected,
        compression_ratio=1 - selected / len(items) if items else 0,
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row
