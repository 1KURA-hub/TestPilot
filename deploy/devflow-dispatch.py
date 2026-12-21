"""AWS-only dispatcher. The bare repository never checks out or executes test code."""
import os
import re
import subprocess
import time

BRANCH = "refs/heads/codex/aitp-cloud"
TREE = open("approved-tree").read().strip()
KEY = "devflow:current"
os.environ.update(
    GIT_SSH_COMMAND="ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes "
    "-o UserKnownHostsFile=/opt/aitp/devflow/known_hosts -i /opt/aitp/devflow/key",
    GIT_AUTHOR_NAME="AITP", GIT_COMMITTER_NAME="AITP",
    GIT_AUTHOR_EMAIL="aitp@users.noreply.github.com", GIT_COMMITTER_EMAIL="aitp@users.noreply.github.com",
)


def run(*cmd):
    return subprocess.check_output(cmd, text=True, timeout=45).strip()


def db(*cmd):
    return run("docker", "exec", "aitp-prod-redis-1", "redis-cli", "--raw", *cmd)


def git(*cmd):
    return run("git", "--git-dir=repo.git", *cmd)


def dispatch():
    db("SET", "devflow:online", "1", "EX", "90")
    if db("HGET", KEY, "status") != "queued":
        return
    request = db("HGET", KEY, "id")
    if not re.fullmatch("[0-9a-f]{32}", request):
        raise ValueError("Invalid request")
    try:
        git("fetch", "--no-tags", "origin", BRANCH)
        if git("rev-parse", "FETCH_HEAD^{tree}") != TREE:
            raise ValueError("Branch changed; review the new tree before enabling")
        sha = git("commit-tree", TREE, "-p", "FETCH_HEAD", "-m", "AITP run " + request)
        if db("HGET", KEY, "id") != request:
            return
        db("HSET", KEY, "sha", sha, "status", "running")
        git("push", "origin", sha + ":" + BRANCH)
        print("Dispatched", request, sha, flush=True)
    except Exception:
        if db("HGET", KEY, "id") == request:
            db("HSET", KEY, "status", "dispatch_error")
        raise


while True:
    dispatch()
    time.sleep(10)
