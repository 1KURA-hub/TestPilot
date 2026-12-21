import asyncio
from urllib.parse import urlsplit

from sqlalchemy import select, text

from app.core.config import settings
from app.core.db import Session, engine
from app.models import Project, TestCase, User
from app.schemas.dsl import ApiCase
from app.schemas.platform import ProjectSettings


def project_settings(sbx):
    base = settings.internal_target_base.rstrip("/")
    return ProjectSettings(
        internal_target_base=f"{base}/s/{sbx}",
        public_target_base=f"{settings.public_target_base.rstrip('/')}/s/{sbx}",
        allowed_hosts=[urlsplit(base).hostname],
    ).model_dump()


def step(name, path, body=None, status=200, extract=None, protected=False):
    req = {"method": "POST" if body else "GET", "path": "/api/" + path}
    if body:
        req["json"] = body
    if protected:
        req["headers"] = {"Authorization": "Bearer {{token}}"}
    return {
        "kind": "http", "id": name, "name": name, "request": req,
        "extract": [{"var": k, "from": "body", "expr": v} for k, v in (extract or {}).items()],
        "assert": [{"type": "status", "eq": status}],
    }


login = step("login", "auth/token", {"username": "demo", "password": "demo123"},
             extract={"token": "$.token"})
create = step("create", "orders", {"sku_id": 1, "quantity": 1}, 201,
              {"order_id": "$.data.order_id"}, True)
cases = {
    "获取商品列表": [step("products", "products")],
    "登录并创建订单": [login, create],
    "登录、创建并查询订单": [login, create, step("query", "orders/{{order_id}}", protected=True)],
    "满百优惠券校验": [step("coupon", "coupons/validate", {"amount": 100, "coupon_code": "SAVE10"})],
}


async def ensure_template(db):
    await db.execute(text("SELECT pg_advisory_xact_lock(21002)"))
    project = await db.scalar(select(Project).where(Project.is_template).order_by(Project.id))
    if not project:
        user = User(username="template", is_guest=False)
        db.add(user)
        await db.flush()
        project = Project(owner_id=user.id, name="AITP 模板", is_template=True,
                          sandbox_id="template", settings=project_settings("template"))
        db.add(project)
        await db.flush()
    from app.models import Environment
    from app.core.environments import default_env
    if not await db.scalar(select(Environment.id).filter_by(project_id=project.id,is_default=True)):
        db.add(default_env(project))
    existing = set(await db.scalars(select(TestCase.title).filter_by(project_id=project.id)))
    for title, steps in cases.items():
        if title in existing:
            continue
        ApiCase(case_type="api", steps=steps)
        refs = [s["request"]["method"] + " " + s["request"]["path"] for s in steps]
        db.add(TestCase(project_id=project.id, title=title, case_type="api", category="positive",
                        priority=0, status="active", steps=steps, endpoint_refs=refs, field_refs=[],
                        tags=["smoke"], source="seed", citations=[]))
    await db.flush()
    return project


async def main():
    async with Session.begin() as db:
        template = await ensure_template(db)
    print(f"Template {template.id} ready ({len(cases)} minimal cases)")
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
