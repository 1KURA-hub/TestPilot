import asyncio
import hashlib
import hmac
import json
import shutil
import time
from datetime import datetime, timedelta, timezone

import httpx
from app.core.db import Session
from app.core.environments import decrypt, pinned
from app.models import Channel, Delivery
from app.services.ci import ROOT
from sqlalchemy import func, select


async def notify(db, pid, key, payload):
    channel = await db.scalar(select(Channel).filter_by(project_id=pid, enabled=True))
    if channel:
        db.add(Delivery(project_id=pid, channel_id=channel.id, event_key=key, payload=payload))


async def deliver(ctx):
    for _ in range(10):
        async with Session.begin() as db:
            item = await db.scalar(
                select(Delivery)
                .filter_by(status="pending")
                .where(Delivery.next_at <= func.now())
                .order_by(Delivery.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if not item:
                return
            channel = await db.get(Channel, item.channel_id)
            if not channel.enabled:
                item.status = "disabled"
                continue
            item.attempts += 1
            try:
                body = json.dumps(item.payload).encode()
                signature = hmac.new(
                    decrypt(channel.secret_enc).encode(), body, hashlib.sha256
                ).hexdigest()
                async with httpx.AsyncClient(trust_env=False, timeout=5) as client:
                    resp = await pinned(
                        client,
                        "POST",
                        decrypt(channel.url_enc),
                        content=body,
                        webhook=True,
                        headers={
                            "Content-Type": "application/json",
                            "X-AITP-Delivery": str(item.id),
                            "X-AITP-Signature": "sha256=" + signature,
                        },
                    )
                    resp.raise_for_status()
                item.status = "sent"
                item.last_error = None
            except Exception as exc:
                item.last_error = type(exc).__name__
                if item.attempts >= 4:
                    item.status = "failed"
                else:
                    item.next_at = datetime.now(timezone.utc) + timedelta(
                        minutes=(1, 5, 15)[item.attempts - 1]
                    )


async def clean_ci(ctx):
    for directory in ROOT.glob("*"):
        if directory.name.isdecimal() and directory.stat().st_mtime < time.time() - 7 * 86400:
            await asyncio.to_thread(shutil.rmtree, directory, ignore_errors=True)
