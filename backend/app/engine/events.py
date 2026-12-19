import json
import time

from sqlalchemy import select
from sse_starlette.sse import EventSourceResponse, ServerSentEvent

from app.core.db import Session
from app.core.redis import redis
from app.models import RunResult, TestRun


def payload(run_id, msg, case_id=None, step=None, level="info", data_row=None, **extra):
    return json.dumps(dict(run_id=run_id, case_id=case_id, step=step, level=level, msg=msg,
                           ts=int(time.time()*1000), data_row=data_row, **extra), ensure_ascii=False)


async def emit(run_id, event, msg, **values):
    await redis.xadd(f"run:{run_id}:events", {"event": event, "data": payload(run_id, msg, **values)},
                     maxlen=3000, approximate=True)


async def stream(run_id, cursor):
    key = f"run:{run_id}:events"
    while True:
        entries = await redis.xread({key: cursor}, block=1000, count=100)
        if entries:
            for _, rows in entries:
                for cursor, fields in rows:
                    yield {"id": cursor, **fields}
                    if fields["event"] == "run_finished":
                        return
            continue
        async with Session() as db:
            run = await db.get(TestRun, run_id)
            if not run or run.status in ("queued", "running"):
                if not run:
                    return
                continue
            tail = await redis.xrevrange(key, count=1)
            if tail:
                if await redis.xread({key: cursor}, count=1):
                    continue
                if tail[0][1]["event"] == "run_finished":
                    return
            results = (await db.scalars(select(RunResult).filter_by(run_id=run_id)
                                        .order_by(RunResult.id))).all()
        for row in results:
            yield {"event": "case_finished", "data": payload(
                run_id, row.status, case_id=row.case_id, data_row=row.data_row, status=row.status, duration_ms=row.duration_ms)}
        yield {"event": "run_finished", "data": payload(run_id, run.status, status=run.status, stats=run.stats)}
        return


def event_response(run_id, cursor):
    return EventSourceResponse(
        stream(run_id, cursor), ping=15,
        ping_message_factory=lambda: ServerSentEvent(event="heartbeat", data=payload(run_id, "heartbeat")),
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
