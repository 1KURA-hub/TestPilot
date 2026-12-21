import asyncio
from contextlib import asynccontextmanager
from urllib.parse import urlsplit
from uuid import uuid4

from app.core.config import settings
from app.core.redis import redis

ACQUIRE = """
local t = tonumber(redis.call('TIME')[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', t)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
redis.call('ZADD', KEYS[1], t+120, ARGV[2])
redis.call('EXPIRE', KEYS[1], 121)
return 1
"""


def allowed(url, project):
    base = settings.internal_target_base.rstrip("/") + "/s/" + project.sandbox_id
    if getattr(project, "external", False):
        u = urlsplit(url)
        return (
            u.scheme in ("http", "https")
            and u.hostname in project.settings["allowed_hosts"]
            and not u.username
        )
    return (
        url.startswith(base + "/")
        and urlsplit(url).scheme in ("http", "https")
        and urlsplit(url).hostname in project.settings["allowed_hosts"]
        and not any(x in urlsplit(url).path for x in ("..", "%", "\\"))
    )


class BrowserPool:
    def __init__(self):
        self.slots = asyncio.Semaphore(settings.ui_concurrency)
        self.condition = asyncio.Condition()
        self.active = self.count = 0
        self.driver = self.browser = None

    async def close(self, ctx):
        if self.browser:
            await self.browser.close()
        if self.driver:
            await self.driver.stop()

    async def acquire(self):
        from playwright.async_api import async_playwright

        async with self.condition:
            await self.condition.wait_for(lambda: self.count < 50 or not self.active)
            if not self.driver:
                self.driver = await async_playwright().start()
            if self.count >= 50 or not self.browser or not self.browser.is_connected():
                if self.browser:
                    await self.browser.close()
                self.browser = await self.driver.chromium.launch(
                    headless=True, args=["--disable-dev-shm-usage"]
                )
                self.count = 0
            context = await self.browser.new_context(service_workers="block", accept_downloads=False)
            self.active += 1
            self.count += 1
            return context

    @asynccontextmanager
    async def context(self, project):
        async def guard(route):
            if not allowed(route.request.url, project):
                return await route.abort()
            if getattr(project, "external", False):
                import httpx
                from app.core.environments import pinned

                req = route.request
                try:
                    async with httpx.AsyncClient(trust_env=False, timeout=10) as client:
                        response = await pinned(
                            client,
                            req.method,
                            req.url,
                            headers=await req.all_headers(),
                            content=req.post_data_buffer,
                        )
                    if 300 <= response.status_code < 400:
                        return await route.abort()
                    headers = {
                        k: v
                        for k, v in response.headers.items()
                        if k not in ("content-encoding", "content-length", "transfer-encoding")
                    }
                    return await route.fulfill(
                        status=response.status_code, headers=headers, body=response.content
                    )
                except Exception:
                    return await route.abort()
            # Never let Chromium follow unchecked redirects.
            response = await route.fetch(max_redirects=0, timeout=10000)
            if 300 <= response.status < 400:
                return await route.abort()
            await route.fulfill(response=response)

        async with self.slots:
            key = uuid4().hex
            while not await redis.eval(ACQUIRE, 1, "sem:ui", settings.ui_concurrency, key):
                await asyncio.sleep(0.1)
            try:
                context = await self.acquire()
                try:
                    await context.route("**/*", guard)
                    await context.route_web_socket("**/*", lambda ws: ws.close())
                    yield context
                finally:
                    try:
                        await context.close()
                    finally:
                        async with self.condition:
                            self.active -= 1
                            self.condition.notify_all()
            finally:
                await redis.zrem("sem:ui", key)


pool = BrowserPool()
