from hashlib import sha256

import httpx
from app.engine.browser_pool import allowed
from app.models import ApiSpec, Project
from app.services.llm_gateway import canonical
from fastapi import HTTPException
from sqlalchemy import select


def resolve(raw, schema):
    seen = set()
    while "$ref" in schema:
        ref = schema["$ref"]
        if not ref.startswith("#/") or ref in seen:
            raise ValueError("Invalid local reference")
        seen.add(ref)
        schema = raw
        for key in ref[2:].split("/"):
            schema = schema[key.replace("~1", "/").replace("~0", "~")]
    return schema


def operations(raw):
    if not str(raw.get("openapi", "")).startswith("3."):
        raise ValueError("Expected OpenAPI 3")
    for path, methods in raw["paths"].items():
        for method, op in methods.items():
            if method.lower() in ("get", "post", "put", "patch", "delete", "head", "options"):
                yield method.upper() + " " + path, op


def schema_of(raw, body):
    content = resolve(raw, body).get("content", {})
    return resolve(raw, content.get("application/json", {}).get("schema", {}))


def flatten(raw):
    fields = []
    visits = 0

    def walk(node, path, seen):
        nonlocal visits
        visits += 1
        if visits > 10000 or len(seen) > 60:
            raise ValueError("Excessive schema expansion")
        node = resolve(raw, node)
        if id(node) in seen:
            return
        seen = seen | {id(node)}
        for group in ("allOf", "oneOf", "anyOf"):
            for option in node.get(group, []):
                walk(option, path, seen)
        if "items" in node:
            walk(node["items"], path + "[]", seen)
        for name, child in node.get("properties", {}).items():
            child = resolve(raw, child)
            full = path + "." + name
            kind = next(
                (o["type"] for o in child.get("anyOf", []) if o.get("type") not in (None, "null")), None
            )
            fields.append(
                dict(
                    endpoint=endpoint,
                    loc=loc,
                    path=full,
                    type=child.get("type", kind or "object"),
                    required=name in node.get("required", []),
                )
            )
            if len(fields) > 5000:
                raise ValueError("Excessive schema size")
            walk(child, full, seen)

    for endpoint, op in operations(raw):
        loc = "req"
        walk(schema_of(raw, op.get("requestBody", {})), "$", set())
        for param in op.get("parameters", []):
            param = resolve(raw, param)
            fields.append(
                dict(
                    endpoint=endpoint,
                    loc=loc,
                    path="$." + param["name"],
                    type=param.get("schema", {}).get("type", "string"),
                    required=param.get("required", False),
                )
            )
        loc = "resp"
        for status, body in op.get("responses", {}).items():
            if str(status).startswith("2"):
                walk(schema_of(raw, body), "$", set())
    return fields


async def live(project):
    url = project.settings["internal_target_base"] + "/openapi.json"
    if not allowed(url, project):
        raise HTTPException(403, "Target not allowed")
    try:
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False) as client:
            return (await client.get(url)).raise_for_status().json()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(502, "Target unavailable") from exc


async def ingest(db, owner, body):
    from app.services.rag import index

    project = await db.get(Project, owner.project_id, with_for_update={"key_share": True})
    raw = body.raw if hasattr(body, "raw") else await live(project)
    data = canonical(raw).encode()
    digest = sha256(data).hexdigest()
    spec = await db.scalar(select(ApiSpec).filter_by(project_id=project.id, content_hash=digest))
    if spec:
        return dict(spec_id=spec.id, version=spec.version, is_new=False)
    await index(db, owner, "openapi.json", "openapi", data)
    spec = ApiSpec(
        project_id=project.id,
        raw=raw,
        fields_flat=flatten(raw),
        content_hash=digest,
        source=getattr(body, "source", "upload"),
        version=str(raw["info"]["version"]),
    )
    db.add(spec)
    await db.commit()
    return dict(spec_id=spec.id, version=spec.version, is_new=True)
