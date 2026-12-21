from arq import cron
from app.services.notifications import deliver, clean_ci
from worker.cleanup import cleanup_guests
from app.engine.browser_pool import pool
from app.engine.runner import execute_run, reap_interrupted, RUN_TIMEOUT
from arq.connections import RedisSettings

from app.core.config import settings


async def ping(ctx):
    return await ctx["redis"].ping()


class WorkerSettings:
    cron_jobs = [
        cron(reap_interrupted, second=30),
        cron(deliver, second=10),
        cron(clean_ci, hour=2, minute=10),
        cron(cleanup_guests, minute=0),
    ]
    functions = [ping, execute_run]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    on_shutdown = pool.close
    job_timeout = RUN_TIMEOUT
    max_jobs = settings.worker_max_jobs
    health_check_key = settings.worker_health_key
    health_check_interval = 5
