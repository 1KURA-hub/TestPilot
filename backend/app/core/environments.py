import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import httpx
from cryptography.fernet import Fernet
from fastapi import HTTPException
from sqlalchemy import select

from app.core.config import settings
from app.models import Environment, User


def cipher():
    try:
        return Fernet(settings.app_secret.encode())
    except ValueError:
        raise HTTPException(503, "Configure APP_SECRET first")


def encrypt(value):
    return cipher().encrypt(value.encode()).decode()


def decrypt(value):
    return cipher().decrypt(value.encode()).decode()


async def public_host(host):
    try:
        if not host or any(c in host for c in "%/\\@ "):
            raise ValueError()
        answers = await asyncio.get_running_loop().getaddrinfo(host, None, type=socket.SOCK_STREAM)
        ips = [ipaddress.ip_address(a[4][0]) for a in answers]
        if not ips or any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in ips):
            raise ValueError()
        return str(ips[0])
    except (ValueError, OSError, UnicodeError):
        raise HTTPException(422, "Public host required")


async def checked_url(url, webhook=False, request=False):
    try:
        u = urlsplit(url)
        if (
            u.scheme not in (["https"] if webhook else ["https", "http"])
            or not u.hostname
            or u.username is not None
            or u.fragment
            or (not webhook and not request and u.query)
            or "\\" in url
            or u.port == 0
            or httpx.URL(url).host != u.hostname
        ):
            raise ValueError()
    except (ValueError, httpx.InvalidURL):
        raise HTTPException(422, "Invalid URL")
    return await public_host(u.hostname)


async def pinned(client, method, url, headers=None, webhook=False, **kwargs):
    # Connect to the validated address without a second DNS lookup.
    addr = await checked_url(url, webhook, request=True)
    original = httpx.URL(url)
    # Stream identity bytes, so compression cannot invalidate the memory bound.
    async with client.stream(
        method,
        original.copy_with(host=addr),
        headers={
            **{k: v for k, v in (headers or {}).items() if k.lower() not in ("host", "accept-encoding")},
            "host": original.netloc.decode(),
            "accept-encoding": "identity",
        },
        extensions={"sni_hostname": original.host},
        follow_redirects=False,
        **kwargs,
    ) as response:
        if webhook:
            return response
        if response.headers.get("content-encoding", "identity").lower() != "identity":
            raise httpx.DecodingError("Unexpected compressed response")
        content = bytearray()
        async for block in response.aiter_bytes(chunk_size=65536):
            if len(content) + len(block) > 8 * 1024 * 1024:
                raise httpx.DecodingError("External response exceeds 8 MiB")
            content.extend(block)
        return httpx.Response(
            response.status_code,
            headers=response.headers,
            content=bytes(content),
            request=response.request,
        )


def default_env(project):
    return Environment(
        project_id=project.id,
        name="default",
        base_url=project.settings["internal_target_base"],
        allowed_hosts=project.settings["allowed_hosts"],
        variables=[],
        is_default=True,
    )


async def environment(db, pid, eid=None):
    env = await db.scalar(
        select(Environment)
        .filter_by(project_id=pid)
        .where(Environment.id == eid if eid is not None else Environment.is_default)
        .with_for_update(read=True)
    )
    if not env:
        raise HTTPException(422, "Unknown environment")
    return env


async def runtime(db, project, eid):
    if eid is None:
        return project
    env = await environment(db, project.id, eid)
    guest = await db.scalar(select(User.is_guest).filter_by(id=project.owner_id))
    if guest:
        return project
    db.expunge(project)
    project.external = env.base_url != project.settings["internal_target_base"]
    if project.external:
        await checked_url(env.base_url)
    project.settings = {
        **project.settings,
        "internal_target_base": env.base_url,
        "allowed_hosts": env.allowed_hosts,
    }
    project.variables = {
        v["key"]: decrypt(v["value"]) if v["secret"] else v["value"] for v in env.variables
    }
    project.sensitive = any(v["secret"] for v in env.variables)
    return project
