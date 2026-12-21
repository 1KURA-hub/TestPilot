from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.v1 import (
    build_groups,
    ci,
    contracts,
    devflow,
    flaky,
    generations,
    guest,
    knowledge,
    projects,
    regressions,
    repair,
    repositories,
    scenarios,
    suites,
    system,
)
from app.core.db import engine
from app.core.errors import install_errors
from app.core.redis import redis


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        await redis.aclose()
        await engine.dispose()


app = FastAPI(title="AITP", version="1.0", lifespan=lifespan)
install_errors(app)
app.include_router(system.router, prefix="/api/v1")
app.include_router(devflow.router, prefix="/api/v1")
app.include_router(guest.router, prefix="/api/v1")
app.include_router(contracts.router, prefix="/api/v1")

app.include_router(projects.router, prefix="/api/v1")
app.include_router(ci.router, prefix="/api/v1")
app.include_router(build_groups.router, prefix="/api/v1")
app.include_router(suites.router, prefix="/api/v1")
app.include_router(repair.router, prefix="/api/v1")
app.include_router(flaky.router, prefix="/api/v1")
app.include_router(repositories.router, prefix="/api/v1")
app.include_router(knowledge.router, prefix="/api/v1")
app.include_router(knowledge.ci, prefix="/api/v1")
app.include_router(scenarios.router, prefix="/api/v1")
app.include_router(generations.router, prefix="/api/v1")

app.include_router(regressions.router, prefix="/api/v1")
