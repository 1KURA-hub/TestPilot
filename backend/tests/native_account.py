"""Short-lived local evaluation account. Never accepts a user ID to delete."""

import asyncio
import json
import secrets

from app.api.v1.projects import hash_password
from app.core.db import Session
from app.models import User
from sqlalchemy import delete


async def main():
    login = {"username": secrets.token_hex(12), "password": secrets.token_hex(24)}
    async with Session.begin() as db:
        user = User(
            username=login["username"],
            password_hash=hash_password(login["password"]),
            is_guest=False,
        )
        db.add(user)
    try:
        print(json.dumps(login), flush=True)
        await asyncio.to_thread(input)
    finally:
        async with Session.begin() as db:
            await db.execute(delete(User).filter_by(id=user.id))


if __name__ == "__main__":
    asyncio.run(main())
