"""Forward only numeric task IDs to an immutable Actions dispatch branch."""

import os
import re
import subprocess
import time
from pathlib import Path

branch = "refs/heads/codex/aitp-dispatch"
tree = Path("native-tree").read_text().strip()
rid = int(Path("native-repository").read_text())
os.environ.update(
    GIT_SSH_COMMAND="ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes "
    "-o UserKnownHostsFile=/opt/aitp/devflow/known_hosts -i /opt/aitp/devflow/key",
    GIT_AUTHOR_NAME="AITP",
    GIT_COMMITTER_NAME="AITP",
    GIT_AUTHOR_EMAIL="aitp@users.noreply.github.com",
    GIT_COMMITTER_EMAIL="aitp@users.noreply.github.com",
)


def command(*args):
    return subprocess.check_output(args, text=True, timeout=45).strip()


def git(*args):
    return command("git", "--git-dir=repo.git", *args)


def poll():
    sql = f"""SELECT g.id FROM git_regressions g
    JOIN repositories r ON r.id=g.repository_id JOIN git_snapshots s ON s.id=g.snapshot_id
    WHERE g.status='waiting' AND r.id={rid} AND r.github_id='1462445787'
      AND r.workflow='.github/workflows/aitp.yml' AND r.default_branch='main'
      AND r.unbound_at IS NULL AND s.status='published' AND s.branch='main'
    ORDER BY g.id LIMIT 10"""
    tasks = command(
        "docker",
        "exec",
        "aitp-prod-postgres-1",
        "sh",
        "-c",
        'psql -XAt -U "$POSTGRES_USER" "$POSTGRES_DB" -c "$1"',
        "poll",
        sql,
    )
    for task in tasks.splitlines():
        if not re.fullmatch("[1-9][0-9]*", task):
            raise ValueError("Invalid task")
        if (
            command(
                "docker",
                "exec",
                "aitp-prod-redis-1",
                "redis-cli",
                "SET",
                "devflow:native:" + task,
                "1",
                "NX",
                "EX",
                "300",
            )
            != "OK"
        ):
            continue
        ref = "refs/aitp/native"
        git("fetch", "--no-tags", "--no-write-fetch-head", "origin", branch + ":" + ref)
        if git("rev-parse", ref + "^{tree}") != tree:
            raise ValueError("Review dispatch tree before resuming")
        sha = git("commit-tree", tree, "-p", ref, "-m", "AITP-task-" + task)
        git("push", "origin", sha + ":" + branch)
        print("Dispatched", task, sha, flush=True)
        break


while True:
    poll()
    time.sleep(15)
