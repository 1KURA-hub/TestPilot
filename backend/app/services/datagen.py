from math import ceil, floor

from app.models import ApiSpec, Dataset
from app.schemas import platform as p
from app.services import llm_gateway, rag, specs
from app.services.cases import owned
from fastapi import HTTPException
from pydantic import BaseModel, PositiveInt
from sqlalchemy import select


class Constraints(BaseModel):
    max_total: PositiveInt | None
    coupon_min: PositiveInt | None


def rules(endpoint, op, schema, steps, strategies, limits):
    props = schema.get("properties", {})
    order = endpoint == "POST /api/orders"
    coupon = endpoint == "POST /api/coupons/validate"
    success = next((int(k) for k in op.get("responses", {}) if k.isdigit() and k.startswith("2")), 200)
    examples = dict(
        sku_id=1,
        quantity=1,
        currency="CNY",
        amount=100,
        username="demo",
        password="demo123",
        coupon_code="SAVE10",
    )
    base = {
        k: examples.get(
            k, v.get("example", v.get("minimum", 1) if v.get("type") in ("integer", "number") else "x")
        )
        for k, v in props.items()
        if k in schema.get("required", [])
    }
    for key, value in base.items():
        if props[key].get("type") == "integer" and isinstance(value, float):
            base[key] = ceil(value)
    rows = []

    def add(category, name, changes, status):
        if category not in strategies:
            return
        if op.get("security") and not any(
            k.lower() == "authorization" for k in steps[-1]["request"].get("headers", {})
        ):
            status = 401
        rows.append(
            dict(name=name, category=category, values={**base, **changes}, expect={"status": status})
        )

    add("equivalence", "有效请求", {}, success)
    if order:
        add("equivalence", "满百九折", dict(sku_id=1, quantity=1, coupon_code="SAVE10"), success)
        add("invalid", "未知 SKU", dict(sku_id=9999), 404)
        ceiling = (limits.max_total or 50000) // 1000
        if 0 < ceiling < 99:
            for n in [ceiling, ceiling + 1]:
                add(
                    "boundary",
                    f"总额 {n * 1000}",
                    dict(sku_id=3, quantity=n),
                    success if n == ceiling else 400,
                )
    if coupon or order:
        threshold = limits.coupon_min or 100
        if coupon:
            for n in [threshold - 1, threshold]:
                add(
                    "boundary",
                    f"用券金额 {n}",
                    dict(amount=n),
                    success if n == threshold else 400 if n > 0 else 422,
                )
        else:
            for qty in [1, 2]:
                add(
                    "boundary",
                    f"用券 {qty * 50}",
                    dict(sku_id=2, quantity=qty, coupon_code="SAVE10"),
                    success if qty * 50 >= threshold else 400,
                )
    for name, prop in props.items():
        variants = prop.get("anyOf", [prop])
        field = next((v for v in variants if v.get("type") != "null"), prop)
        kind = field.get("type")
        if kind in ("integer", "number"):
            lo = field.get("minimum", field.get("exclusiveMinimum", 0) + 1)
            hi = field.get("maximum")
            if kind == "integer":
                # OpenAPI may encode integral bounds as 1.0. Strict JSON consumers
                # distinguish integer tokens from floats, including rejected neighbours.
                lo = ceil(field["minimum"]) if "minimum" in field else None
                hi = floor(hi) if hi is not None else None
                if "exclusiveMinimum" in field:
                    lower = floor(field["exclusiveMinimum"]) + 1
                    lo = max(lo, lower) if lo is not None else lower
                if "exclusiveMaximum" in field:
                    upper = ceil(field["exclusiveMaximum"]) - 1
                    hi = min(hi, upper) if hi is not None else upper
            if "minimum" in field or "exclusiveMinimum" in field or hi is not None:
                boundaries = {
                    bound + delta for bound in (lo, hi) if bound is not None for delta in (-1, 0, 1)
                }
                for n in sorted(boundaries):
                    valid = (lo is None or n >= lo) and (hi is None or n <= hi)
                    add("boundary", f"{name}={n}", {name: n}, success if valid else 422)
            add("invalid", name + " 负值", {name: -1}, 404 if order and name == "sku_id" else 422)
            add("invalid", name + " 类型错误", {name: "abc"}, 422)
        if kind == "string":
            lo, hi = field.get("minLength", 0), field.get("maxLength", 256)
            if not 0 <= lo <= hi <= 8192:
                raise HTTPException(422, "Unsupported string bounds")
            for n in sorted({0, max(0, lo - 1), lo, lo + 1, hi - 1, hi, hi + 1}):
                status = success if lo <= n <= hi or ("maxLength" not in field and n > hi) else 422
                if name == "coupon_code":
                    status = 400
                if name in ("username", "password"):
                    status = 401
                add("invalid" if n > hi else "boundary", f"{name} 长度 {n}", {name: "x" * n}, status)
            add("invalid", name + " 类型错误", {name: []}, 422)
        add(
            "invalid",
            name + " 空值",
            {name: None},
            success if any(v.get("type") == "null" for v in variants) else 422,
        )
    links = {x["var"]: "{{" + x["var"] + "}}" for step in steps[:-1] for x in step.get("extract", [])}
    if links:
        add("linked", "前置提取 " + ", ".join(links), links, success)
    return rows


async def generate(db, owner, cid, body):
    case = await owned(db, owner, cid)
    if case.case_type != "api" or not case.endpoint_refs:
        raise HTTPException(422, "Expected API case")
    endpoint = case.endpoint_refs[-1]
    candidates = list(
        await db.scalars(select(ApiSpec).filter_by(project_id=owner.project_id).order_by(ApiSpec.id.desc()))
    )
    # Both target versions ship with the template. Prefer the active sandbox contract.
    if candidates and candidates[0].source == "target_live":
        from app.api.v1.guest import proxy

        flags = await proxy(owner)
        version = "2.0" if flags.contract_v2 else "1.0"
        candidates.sort(key=lambda spec: spec.version != version)
    for spec in candidates:
        op = dict(specs.operations(spec.raw)).get(endpoint)
        if op:
            break
    else:
        raise HTTPException(422, "Import matching OpenAPI spec first")
    schema = specs.schema_of(spec.raw, op.get("requestBody", {}))
    meta = p.AiMeta(cache_hit=False, tokens=0, latency_ms=0)
    limits = Constraints(max_total=None, coupon_min=None)
    mode = "rules"
    if body.use_llm:
        try:
            query = endpoint + " " + " ".join(schema.get("properties", {})) + " 取值 范围 规则"
            hits = await rag.search(db, owner, p.Search(query=query, doc_types=["rule", "requirement"]))
            limits, meta = await llm_gateway.chat(
                owner,
                "datagen",
                Constraints,
                "提取单笔订单原价上限 max_total 和 SAVE10 使用下限 coupon_min，单位元，缺失填 null。",
                [h.content for h in hits],
                query,
            )
            mode = "enhanced"
        except HTTPException as exc:
            if exc.status_code == 429:
                raise
            mode = "fallback"
    rows = rules(endpoint, op, schema, case.steps, body.strategies, limits)
    if not rows:
        raise HTTPException(422, "No applicable strategies or missing extraction")
    item = Dataset(
        case_id=cid,
        name=case.title + " 数据",
        rows=rows,
        strategy=dict(**body.model_dump(), mode=mode, constraints=limits.model_dump()),
    )
    db.add(item)
    await db.commit()
    return dict(dataset=item, meta=meta)
