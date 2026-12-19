import asyncio
import json
from datetime import UTC, datetime
from hashlib import sha256
from time import monotonic

import httpx
from app.core.config import settings
from app.core.redis import redis
from app.models import LLMCache, LLMCall
from app.schemas.platform import AiMeta
from fastapi import HTTPException
from pydantic import FiniteFloat, TypeAdapter, ValidationError
from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

# Keep audits durable on request rollback without waiting for the request pool.
Session = async_sessionmaker(
    create_async_engine(settings.database_url, poolclass=NullPool), expire_on_commit=False
)


def keys(owner):
    today = datetime.now(UTC).strftime("%Y%m%d")
    return f"rl:ai:{owner.user.id}:{today}", f"llm:budget:{today}"


async def quota(owner):
    used, tokens = await redis.mget(*keys(owner))
    live = settings.llm_api_key and int(tokens or 0) < settings.llm_daily_token_budget
    return max(0, settings.guest_ai_daily_limit - int(used or 0)), "live" if live else "cache_only"


def strict_schema(model):
    def visit(node):
        if isinstance(node, list):
            return [visit(x) for x in node]
        if not isinstance(node, dict):
            return node
        if node.get("type") == "object":
            if "properties" not in node:
                raise ValueError("Free-form objects are unsupported")
            node.update(required=list(node["properties"]), additionalProperties=False)
        return {
            k: visit(v) for k, v in node.items() if k not in ("default", "title") or isinstance(v, dict)
        }

    return visit(model.model_json_schema())


def canonical(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


async def post(url, key, body):
    async with httpx.AsyncClient(timeout=60, trust_env=False) as client:
        response = await client.post(url, headers={"Authorization": "Bearer " + key}, json=body)
        return response.raise_for_status().json()


async def invoke(owner, purpose, payload, output=None):
    start = monotonic()
    model = settings.llm_model if output else settings.embed_model
    secret = settings.llm_api_key if output else settings.embed_api_key
    key = sha256(canonical([model, purpose, payload]).encode()).hexdigest()
    audit = LLMCall(
        project_id=owner.project_id,
        user_id=owner.user.id,
        model=model,
        purpose=purpose,
        prompt_tokens=0,
        completion_tokens=0,
        prompt_cache_hit_tokens=0,
        repair_retries=0,
        cache_hit=False,
        schema_valid=False,
    )
    counter, budget = keys(owner)

    async def request(url, body):
        data = await post(url, secret, {"model": model, **body})
        usage = data.get("usage", {})
        for field in ("prompt_tokens", "completion_tokens", "prompt_cache_hit_tokens"):
            setattr(audit, field, getattr(audit, field) + usage.get(field, 0))
        total = usage.get("total_tokens", usage.get("prompt_tokens", 0) + usage.get("completion_tokens", 0))
        await redis.pipeline().incrby(budget, total).expire(budget, 172800).execute()
        return data

    async def complete():
        if not output:
            data = await request(settings.embed_base_url.rstrip("/") + "/embeddings", {"input": payload})
            rows = sorted(data["data"], key=lambda r: r["index"])
            vectors = TypeAdapter(list[list[FiniteFloat]]).validate_python([r["embedding"] for r in rows])
            if [r["index"] for r in rows] != list(range(len(payload))) or any(
                len(v) != settings.embed_dim or not any(v) for v in vectors
            ):
                raise ValueError("Invalid embedding batch")
            return vectors
        messages = payload["messages"].copy()
        strict = settings.llm_strict_tools
        for attempt in range(2):
            audit.repair_retries = attempt
            if strict:
                audit.mode = "strict"
                try:
                    data = await request(
                        settings.llm_strict_url.rstrip("/") + "/chat/completions",
                        dict(
                            messages=messages,
                            tools=[
                                {
                                    "type": "function",
                                    "function": dict(
                                        name="submit", strict=True, parameters=payload["schema"]
                                    ),
                                }
                            ],
                            tool_choice="required",
                        ),
                    )
                    raw = data["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"]
                except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
                    strict = False
            if not strict:
                audit.mode = "json_object"
                data = await request(
                    settings.llm_base_url.rstrip("/") + "/chat/completions",
                    dict(messages=messages, response_format={"type": "json_object"}),
                )
                raw = data["choices"][0]["message"]["content"]
            try:
                return output.model_validate_json(raw or "", strict=True).model_dump(mode="json")
            except ValidationError as error:
                if attempt:
                    raise
                messages.extend(
                    [
                        dict(role="assistant", content=raw or ""),
                        dict(role="user", content="修复 json: " + str(error)[:1200]),
                    ]
                )

    try:
        async with Session.begin() as db:
            cached = await db.scalar(
                update(LLMCache)
                .where(LLMCache.key == key)
                .values(hit_count=LLMCache.hit_count + 1)
                .returning(LLMCache.response)
            )
        if cached:
            audit.cache_hit = True
            value = cached["value"]
            audit.mode = cached["mode"]
        else:
            if not secret or int(await redis.get(budget) or 0) >= settings.llm_daily_token_budget:
                raise HTTPException(503, "cache_only")
            if owner.user.is_guest:
                used = await redis.pipeline().incr(counter).expire(counter, 172800).execute()
                if used[0] > settings.guest_ai_daily_limit:
                    raise HTTPException(
                        429,
                        "AI quota exhausted",
                        headers={
                            "X-RateLimit-Remaining": "0",
                            "Retry-After": str(86400 - int(datetime.now(UTC).timestamp()) % 86400),
                        },
                    )
            async with asyncio.timeout(60):
                value = await complete()
            async with Session.begin() as db:
                await db.execute(
                    insert(LLMCache)
                    .values(key=key, purpose=purpose, response={"mode": audit.mode, "value": value})
                    .on_conflict_do_nothing()
                )
        audit.schema_valid = True
    except HTTPException as exc:
        audit.error = exc.detail
        raise
    except (httpx.HTTPError, TimeoutError, KeyError, IndexError, ValueError, TypeError) as exc:
        audit.error = type(exc).__name__
        raise HTTPException(502, "Invalid model response or provider unavailable") from exc
    finally:
        audit.latency_ms = round((monotonic() - start) * 1000)
        async with Session.begin() as db:
            db.add(audit)
    return value, AiMeta(
        cache_hit=audit.cache_hit,
        tokens=audit.prompt_tokens + audit.completion_tokens,
        latency_ms=audit.latency_ms,
    )


def example(schema):
    def render(node):
        if "$ref" in node:
            return render(schema["$defs"][node["$ref"].split("/")[-1]])
        if "anyOf" in node:
            return render(node["anyOf"][0])
        if "enum" in node:
            return node["enum"][0]
        if "properties" in node:
            return {key: render(value) for key, value in node["properties"].items()}
        if "items" in node:
            return [render(node["items"])]
        return {"string": "...", "integer": 1, "number": 1.0, "boolean": True}.get(node.get("type"))

    return canonical(render(schema))


async def chat(owner, purpose, output, instructions, context, user):
    schema = strict_schema(output)
    messages = [
        dict(
            role="system",
            content=instructions
            + " 仅输出 json，JSON Schema: "
            + canonical(schema)
            + " 示例: "
            + example(schema),
        ),
        dict(role="user", content=canonical({"context": context, "input": user})),
    ]
    value, meta = await invoke(owner, purpose, dict(schema=schema, messages=messages), output)
    return output.model_validate(value), meta


async def embed(owner, texts):
    vectors = []
    for i in range(0, len(texts), 16):
        batch, _ = await invoke(owner, "embed", texts[i : i + 16])
        vectors.extend(batch)
    return vectors
