from app.engine.runner import execute_run
from arq.connections import RedisSettings

from app.core.config import settings


async def ping(ctx):
    return await ctx["redis"].ping()


class WorkerSettings:
    functions = [ping, execute_run]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    max_jobs = 4
    health_check_key = settings.worker_health_key
    health_check_interval = 5
