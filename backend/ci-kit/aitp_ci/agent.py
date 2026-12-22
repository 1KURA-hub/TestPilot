"""Read-only browser exploration. Tool names pinned to @playwright/mcp 0.0.88."""

import asyncio
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from aitp_ci.verify import safe_env


def tool(action, value=""):
    if action == "snapshot":
        return "browser_snapshot", {}
    if action == "wait":
        return "browser_wait_for", {"time": 1}
    if action == "hover" and re.fullmatch(r"e\d+", value):
        return "browser_hover", {"target": value, "element": "preview element"}
    raise ValueError("Tool denied")


async def explore(gateway, context, url):
    base = os.environ["AITP_TARGET_BASE"].rstrip("/")
    u = urlsplit(base)
    if (
        not url.startswith(base + "/")
        or u.scheme not in ("https", "http")
        or u.username
        or u.query
        or u.fragment
    ):
        raise ValueError("Preview URL denied")
    if (
        urlsplit(url).netloc != u.netloc
        or ".." in urlsplit(url).path
        or "%" in urlsplit(url).path
    ):
        raise ValueError("Preview URL denied")
    modules = Path(os.environ.get("AITP_NODE_MODULES", "node_modules")).resolve()
    pkg = modules / "@playwright/mcp"
    if json.loads((pkg / "package.json").read_text())["version"] != "0.0.88":
        raise ValueError("Unexpected Playwright MCP version")
    exe = (
        await asyncio.to_thread(
            subprocess.check_output,
            ["node", "-p", "require('playwright').chromium.executablePath()"],
            cwd=modules.parent,
            env=safe_env(),
            text=True,
        )
    ).strip()
    with tempfile.TemporaryDirectory() as work:
        args = [
            str(pkg / "cli.js"),
            "--browser",
            "chromium",
            "--headless",
            "--isolated",
            "--block-service-workers",
            "--allowed-origins",
            f"{u.scheme}://{u.netloc}",
            "--executable-path",
            exe,
            "--output-dir",
            work,
            "--init-page",
            str(Path(__file__).with_name("guard.cjs")),
        ]
        server = StdioServerParameters(
            command="node", args=args, env=safe_env(), cwd=work
        )
        async with (
            asyncio.timeout(480),
            stdio_client(server) as (reader, writer),
            ClientSession(reader, writer) as client,
        ):
            await client.initialize()
            available = {t.name for t in (await client.list_tools()).tools}
            name, params = "browser_navigate", {"url": url}
            while True:
                gateway.budget()
                if name not in available:
                    raise ValueError("MCP tool unavailable")
                gateway.trace.append(name + " pending")
                res = await client.call_tool(name, params)
                gateway.trace[-1] = name + (" failed" if res.isError else " ok")
                if res.isError:
                    message = " ".join(
                        getattr(part, "text", "") for part in res.content
                    )
                    for hint in (
                        "sandbox",
                        "Executable doesn't exist",
                        "ERR_FAILED",
                        "ERR_CONNECTION_REFUSED",
                        "Timeout",
                        "Permission denied",
                        "Target page, context or browser has been closed",
                        "Cannot find module",
                    ):
                        if hint in message:
                            gateway.trace[-1] += ": " + hint
                            break
                    raise ValueError("Browser operation failed")
                scene = "\n".join(getattr(part, "text", "") for part in res.content)
                if name == "browser_navigate":
                    name, params = tool("snapshot")
                    continue
                context["preview"] = scene.encode()[:6000].decode(errors="ignore")
                context["history"] = gateway.trace
                decision = await gateway.choose(context, agent=True)
                if decision.action in (
                    "replace_locator",
                    "wait_for_visible",
                    "abandon",
                ):
                    return decision
                name, params = tool(decision.action, decision.value)
