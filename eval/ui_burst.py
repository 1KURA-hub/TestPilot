"""Submit real UI runs with bounded HTTP admission and verify every terminal status."""
import argparse
import json
import os
import ssl
import subprocess
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from http.cookiejar import CookieJar
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPCookieProcessor, HTTPSHandler, Request, build_opener


class Guest:
    def __init__(self, base):
        tls = ssl.create_default_context(cafile=os.getenv("SSL_CERT_FILE"))
        self.client = build_opener(HTTPCookieProcessor(CookieJar()), HTTPSHandler(context=tls))
        self.base = base.rstrip("/") + "/api/v1"
        self.pending = set()
        self.root = "/projects/" + str(self.request("/auth/guest", {})["project_id"])
        cases = self.request(self.root + "/cases?case_type=ui&status=active")
        self.case_id = next(c["id"] for c in cases if c["title"] == "确认下单")

    def request(self, path, body=None):
        payload = None if body is None else json.dumps(body).encode()
        req = Request(self.base + path, data=payload, headers={"Content-Type": "application/json"})
        try:
            with self.client.open(req, timeout=15) as response:
                return json.load(response)
        except HTTPError as exc:
            raise RuntimeError(f"{path} HTTP {exc.code}, Retry-After={exc.headers.get('Retry-After')}") from exc

    def start(self):
        result = self.request(self.root + "/runs", dict(
            case_ids=[self.case_id], options=dict(heal_enabled=False, use_datasets=False)))
        return result["run_id"]


def burst(base, n):
    # Reserve one guest per ten scheduled jobs. Never retry a rejected admission.
    guests = [Guest(base) for _ in range((n + 9) // 10)]
    start = time.monotonic()
    jobs = []
    with ThreadPoolExecutor(max_workers=12) as executor:
        for i in range(n):
            # Leave room in Nginx's initial 20-request burst for login and case discovery.
            time.sleep(max(0, start + (i + 2 * len(guests) - 17) * .11 - time.monotonic()))
            guest = guests[i % len(guests)]
            jobs.append((guest, executor.submit(guest.start)))
        for guest, future in jobs:
            guest.pending.add(future.result())
    submitted = time.monotonic()
    statuses = Counter()
    while any(g.pending for g in guests):
        if time.monotonic() - submitted > 360:
            raise TimeoutError(f"Unfinished runs: {[sorted(g.pending) for g in guests]}")
        time.sleep(1)
        for guest in guests:
            if not guest.pending:
                continue
            for row in guest.request(guest.root + "/runs"):
                if row["id"] in guest.pending and row["status"] not in ("running", "queued"):
                    guest.pending.remove(row["id"])
                    statuses[row["status"]] += 1
    print(json.dumps(dict(runs=n, guests=len(guests), status=statuses, submit_seconds=round(submitted-start, 2),
                          seconds=round(time.monotonic()-start, 2))))
    return 0 if statuses["passed"] == n else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--prod", action="store_true", help="Use the public HTTPS API")
    parser.add_argument("--base-url", help="Site origin, e.g. https://aitp.example.com")
    args = parser.parse_args()
    if args.runs < 1:
        parser.error("--runs must be positive")
    if args.prod or args.base_url:
        base = args.base_url or os.getenv("PUBLIC_BASE_URL")
        if not base:
            config = subprocess.check_output(["docker", "compose", "-f", "docker-compose.prod.yml",
                                              "config", "--format", "json"])
            base = json.loads(config)["services"]["api"]["environment"]["PUBLIC_BASE_URL"]
        parsed = urlsplit(base)
        if not parsed.hostname or parsed.scheme not in ("http", "https") or args.prod and parsed.scheme != "https":
            parser.error("Provide an HTTP(S) origin. --prod requires HTTPS.")
        raise SystemExit(burst(base, args.runs))
    subprocess.run(["docker", "compose", "-f", "docker-compose.dev.yml", "exec", "-T", "api",
                    "python", "-m", "seeds.probe", str(args.runs)], check=True)
