"""UTC daily counters and a rolling hour for run admission."""
from contextvars import ContextVar
from datetime import datetime, timezone
from hashlib import sha256
from uuid import uuid4

from fastapi import HTTPException

from app.core.config import settings
from app.core.redis import redis

peer = ContextVar("peer", default=None)


def client_id(request):
    # The trusted Nginx appends the connection peer after any client-provided entries.
    address = request.headers.get("x-forwarded-for", request.client.host).rsplit(",", 1)[-1].strip()
    return sha256(address.encode()).hexdigest()


def exhausted(message, retry):
    return HTTPException(429, message, headers={
        "Retry-After": str(max(1, int(retry))), "X-RateLimit-Remaining": "0",
    })


def day():
    now = datetime.now(timezone.utc)
    return now.strftime("%Y%m%d"), 86400 - int(now.timestamp()) % 86400


# Check every ceiling before incrementing any counter. The optional budget is
# read-only here because provider usage is known only after the response.
_DAILY = """
local ttl = tonumber(ARGV[1])
local start = 1
if tonumber(ARGV[2]) >= 0 then
    if tonumber(redis.call('GET', KEYS[1]) or '0') >= tonumber(ARGV[2]) then return 1 end
    start = 2
end
for i=start,#KEYS do
    if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i+3-start]) then return i end
end
for i=start,#KEYS do
    redis.call('INCR', KEYS[i])
    redis.call('EXPIRE', KEYS[i], ttl)
end
return 0
"""


async def admit_guest(ip):
    today, ttl = day()
    if await redis.eval(_DAILY, 1, f"rl:guest:{ip}:{today}", ttl, -1, settings.ip_guest_daily_limit):
        raise exhausted("Guest limit reached", ttl)


async def ai_peer(owner):
    if peer.get():
        return peer.get()
    rid = getattr(owner, "run_id", None)
    if rid is not None:
        ip = await redis.get(f"rl:run-peer:{rid}")
        if ip:
            return ip
    return await redis.get(f"rl:peer:{owner.user.id}") or f"user-{owner.user.id}"


async def admit_ai(owner, counter, budget):
    today, ttl = day()
    keys = [budget]
    limits = []
    if owner.user.is_guest:
        keys.extend([counter, f"rl:ai-ip:{await ai_peer(owner)}:{today}"])
        limits.extend([settings.guest_ai_daily_limit, settings.ip_ai_daily_limit])
    blocked = await redis.eval(_DAILY, len(keys), *keys, ttl, settings.llm_daily_token_budget, *limits)
    if blocked:
        raise exhausted("cache_only" if blocked == 1 else "AI quota exhausted", ttl)


_RUN = """
local now = redis.call('TIME')
local t = tonumber(now[1]) + tonumber(now[2])/1000000
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', t-3600)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
    local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
    return math.ceil(tonumber(first[2] or t)+3600-t)
end
redis.call('ZADD', KEYS[1], t, ARGV[2])
redis.call('EXPIRE', KEYS[1], 3600)
return 0
"""


async def reserve_run(uid):
    key, ticket = f"rl:runs:{uid}", uuid4().hex
    retry = await redis.eval(_RUN, 1, key, settings.guest_runs_hourly_limit, ticket)
    if retry:
        raise exhausted("Run quota exhausted", retry)
    return key, ticket
