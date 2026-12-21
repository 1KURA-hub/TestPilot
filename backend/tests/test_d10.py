import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select

from app.core.db import Session
from app.core.redis import redis
from app.main import app
from app.models import KBDocument, RunResult
from app.schemas.platform import AiMeta
from app.services import analysis, llm_gateway
from seeds.probe import guest, run


def failure(i, kind, path="/api/orders", msg="", status=0, case=None, seconds=0):
    trace = dict(step=1, req=dict(method="POST", url="http://target/s/abcdef123456" + path),
                 resp=dict(status=status, body=""))
    return SimpleNamespace(id=i, case_id=case or i, error_type=kind, error_message=msg,
                           http_trace=[trace], failed_step=1, stack=None,
                           created_at=datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(seconds=seconds))


def test_faults():
    rows = [
        failure(1, "http_5xx", msg="order 100 at 2026-10-03T00:00:00Z", status=500),
        failure(2, "http_5xx", msg="order 938 at 2026-10-04T15:40:01Z", status=500),
        failure(3, "upstream_failed", "/api/pay", case=1),
        failure(4, "upstream_failed"),
        failure(5, "timeout"),
        failure(6, "conn_error", "/api/pay", seconds=20),
        failure(7, "http_5xx", "/api/products", status=503, seconds=30),
        failure(8, "timeout", seconds=31),
        failure(9, "locator_not_found", msg="missing aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"),
        failure(10, "locator_not_found", msg="missing 11111111-bbbb-cccc-dddd-eeeeeeeeeeee"),
        failure(11, "assertion", msg="jsonpath expected eq 3, got 4"),
        failure(12, "assertion", msg="jsonpath expected eq 8, got 9"),
    ]
    clusters = analysis.group(rows[::-1], set())
    assert [c["category"] for c in clusters] == [
        "code_bug", "env_timeout", "script_outdated", "code_bug", "env_timeout"
    ]
    assert clusters[0]["result_ids"] == [1, 2]
    assert clusters[0]["downstream_result_ids"] == [3, 4]
    assert clusters[1]["result_ids"] == [5, 6, 7]
    assert clusters[2]["result_ids"] == [9, 10]
    assert clusters[3]["result_ids"] == [11, 12]
    assert clusters[4]["result_ids"] == [8]
    assert len(rows[0].fingerprint) == 16 and rows[0].fingerprint == rows[1].fingerprint
    assert 1 - len(clusters) / len(rows) > .4
    assert analysis.classify(failure(1, "assertion", msg="latency_ms expected lt")) == "env_timeout"
    assert analysis.classify(failure(1, "path_not_found")) == "script_outdated"
    assert analysis.classify(failure(1, "assertion"), True) == "script_outdated"
    assert analysis.classify(failure(1, "assertion", msg="code_bug: undeclared"), True) == "code_bug"
    unknown = failure(1, None)
    assert analysis.classify(unknown) == "unknown"
    unknown.http_trace[0]["resp"]["body"] = "Traceback (most recent call last)"
    assert analysis.classify(unknown) == "code_bug"


def test_analysis_api(monkeypatch):
    asyncio.run(exercise(monkeypatch))


async def exercise(monkeypatch):
    async with app.router.lifespan_context(app), guest() as (client, owner), guest() as (other, _):
        pid = owner.project_id
        root = f"projects/{pid}"
        cases = (await client.get(root + "/cases?case_type=api")).raise_for_status().json()
        ids = [c["id"] for c in cases if "smoke" in c["tags"]]
        assert len(ids) == 4
        clean = await run(client, pid, ids)
        skipped = (await client.get(f"runs/{clean['id']}/analysis")).raise_for_status().json()
        assert skipped["status"] == "skipped" and skipped["summary"]["noise_reduction"] == 0
        (await client.put(root + "/target/faults", json=dict(order_500=True))).raise_for_status()
        rid = (await run(client, pid, ids))["id"]
        path = f"runs/{rid}/analysis"
        kb = path + "/clusters/c1/to-kb"
        for method, url in [("get", path), ("post", path), ("post", kb)]:
            assert (await other.request(method, url)).status_code == 403
        original = (await client.get(path)).raise_for_status().json()
        assert original["status"] == "done"
        cluster, = original["clusters"]
        assert cluster["rule_category"] == "code_bug" and len(cluster["result_ids"]) == 2
        assert original["summary"]["noise_reduction"] == pytest.approx(.5)
        assert cluster["related_chunks"]
        events = [v["event"] for _, v in await redis.xrange(f"run:{rid}:events")]
        assert events[-2:] == ["analysis_ready", "run_finished"]
        async with Session() as db:
            rows = list(await db.scalars(select(RunResult).filter_by(run_id=rid, status="failed")))
            assert all(r.fingerprint == cluster["fingerprint"] for r in rows)

        chat = AsyncMock(side_effect=RuntimeError("offline"))
        monkeypatch.setattr(llm_gateway, "chat", chat)
        fallback = (await client.post(path)).raise_for_status().json()
        chat.assert_awaited_once()
        assert fallback["summary"]["by_category"] == {"code_bug": 1}
        assert fallback["meta"]["tokens"] == 0 and fallback["clusters"][0]["suggestion"]
        assert not fallback["clusters"][0]["llm_override"]

        edited = "订单优惠券空指针"
        response = (await client.post(kb, json=dict(edited_root_cause=edited))).raise_for_status().json()
        assert (await client.post(kb)).json() == response
        doc_id = response["kb_doc_id"]
        async with Session() as db:
            doc = await db.get(KBDocument, doc_id)
            assert doc.doc_type == "insight" and doc.project_id == pid
        hits = (await client.post(root + "/kb/search", json=dict(query=edited, doc_types=["insight"]))).raise_for_status().json()
        assert any(h["title"] == doc.title and edited in h["content"] and
                   fallback["clusters"][0]["suggestion"] in h["content"] for h in hits)
        assert (await client.get(path)).json()["clusters"][0]["kb_doc_id"] == doc_id
        answer = analysis.Diagnosis(category="env_timeout", root_cause="依赖异常", suggestion="检查网关",
                                    confidence=.87, override_reason="网关日志确认")
        chat.side_effect = None
        chat.return_value = answer, AiMeta(cache_hit=True, tokens=12, latency_ms=8)
        result = (await client.post(path)).raise_for_status().json()
        updated, = result["clusters"]
        assert updated["llm_override"] and answer.override_reason in updated["root_cause"]
        assert updated["kb_doc_id"] == doc_id and result["meta"]["tokens"] == 12
        assert result["summary"]["by_category"] == {"env_timeout": 1}

        # Exercise the dense index separately from the offline seed vector space.
        for document in (await client.get(root + "/kb/documents")).raise_for_status().json():
            (await client.delete(f"kb/documents/{document['id']}")).raise_for_status()
        embed = AsyncMock(return_value=[[1.] + [0.] * 1023])
        monkeypatch.setattr(llm_gateway, "embed", embed)
        dense = (await client.post(kb)).raise_for_status().json()
        embed.assert_awaited_once()
        assert dense["kb_doc_id"] != doc_id
        hits = (await client.post(root + "/kb/search", json=dict(query=answer.root_cause))).raise_for_status().json()
        assert hits[0]["doc_type"] == "insight" and answer.root_cause in hits[0]["content"]


def test_downstream_requires_dependency_evidence():
    root = failure(1, "http_5xx", status=500)
    cascade = failure(2, "assertion", "/api/pay")
    cascade.failed_step = 2
    cascade.http_trace[0]["step"] = 2
    cascade.http_trace.insert(0, root.http_trace[0])
    independent = failure(3, "assertion", "/api/pay")
    independent.failed_step = 2
    independent.http_trace[0]["step"] = 2
    independent.http_trace.insert(0, failure(4, None, status=201).http_trace[0])
    clusters = analysis.group([root, cascade, independent], set())
    assert len(clusters) == 2
    assert clusters[0]["downstream_result_ids"] == [2]
    assert clusters[1]["result_ids"] == [3]


def test_dependency_is_scoped_to_data_row():
    root = failure(1,"assertion",case=9)
    root.data_row="one"
    independent = failure(2,"upstream_failed",case=9)
    independent.data_row="two"
    clusters=analysis.group([root,independent],set())
    assert len(clusters)==2 and not clusters[0]["downstream_result_ids"]
