import asyncio
import shutil
from pathlib import Path

from sqlalchemy import delete, func, select

from app.core.db import Session
from app.core.redis import redis
from app.models import Project, TestRun, User

ARTIFACTS = Path("/artifacts")


def remove_artifacts(run_id):
    directory = ARTIFACTS / f"r{run_id}"
    try:
        shutil.rmtree(directory)
    except FileNotFoundError:
        pass


async def cleanup_guests(ctx):
    async with Session.begin() as db:
        expired = select(User.id).where(User.is_guest, User.expires_at < func.now()).with_for_update(skip_locked=True)
        users = list(await db.scalars(expired))
        if not users:
            return 0
        projects = (await db.execute(select(Project.id, Project.sandbox_id).where(Project.owner_id.in_(users)))).all()
        runs = list(await db.scalars(select(TestRun.id).where(TestRun.project_id.in_([p.id for p in projects]))))
        keys = []
        for rid in runs:
            await asyncio.to_thread(remove_artifacts, rid)
            keys.extend([f"run:{rid}:events", f"rl:run-peer:{rid}"])
        for project in projects:
            keys.extend([f"target:state:{project.sandbox_id}", f"target:faults:{project.sandbox_id}"])
        for uid in users:
            keys.extend([f"rl:runs:{uid}", f"rl:peer:{uid}"])
        await db.execute(delete(User).where(User.id.in_(users)))
        await redis.delete(*keys)
        return len(users)
