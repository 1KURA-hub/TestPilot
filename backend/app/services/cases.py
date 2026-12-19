import re

from app.models import TestCase
from app.schemas.dsl import CaseDSL
from fastapi import HTTPException


async def owned(db, owner, cid, lock=False):
    case = await db.get(TestCase, cid, with_for_update=lock)
    if not case:
        raise HTTPException(404, "Unknown case")
    if case.project_id != owner.project_id:
        raise HTTPException(403, "Case access denied")
    return case


def references(steps):
    endpoints, fields = [], set()
    for step in steps:
        if "request" not in step:
            continue
        req = step["request"]
        path = re.sub(r"{{[^}]+}}", "{id}", req["path"].removeprefix("{{env.target_base}}"))
        endpoints.append(req["method"] + " " + path)
        if isinstance(req.get("json"), dict):
            fields.update("$." + k for k in req["json"])
        fields.update(a["expr"] for a in step.get("extract", []) + step.get("assert", []) if "expr" in a)
    return list(dict.fromkeys(endpoints)), sorted(fields)


def validate(kind, steps):
    try:
        CaseDSL.model_validate(dict(case_type=kind, steps=steps))
    except ValueError as exc:
        raise HTTPException(422, str(exc)[:500]) from exc
