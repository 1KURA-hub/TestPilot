import asyncio
import getpass

from app.api.v1.projects import hash_password
from app.core.db import Session
from app.models import User


async def main():
    name = input("Username: ").strip()
    password = getpass.getpass()
    if not name or len(name) > 100 or not 12 <= len(password) <= 256:
        raise SystemExit("Username required, password must be 12 to 256 characters")
    async with Session.begin() as db:
        db.add(User(username=name, is_guest=False, password_hash=hash_password(password)))


if __name__ == "__main__":
    asyncio.run(main())
