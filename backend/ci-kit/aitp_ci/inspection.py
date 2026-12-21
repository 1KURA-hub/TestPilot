"""Read-only discovery. Only allowlisted configuration files are opened."""

import configparser
import json
import os
import re
import subprocess
from pathlib import Path

import yaml
from aitp_protocol.inspection import (
    Description,
    DetectedRoot,
    Inspection,
    Relative,
    Roots,
    Workflow,
)
from pydantic import TypeAdapter, ValidationError

from aitp_ci.adapters import ADAPTERS

PATH = TypeAdapter(Relative)
WORKFLOW = TypeAdapter(Workflow)
EXCLUDED = {
    "node_modules",
    "vendor",
    "dist",
    "build",
    "target",
    "venv",
    "__pycache__",
    "coverage",
    "allure-results",
    "allure-report",
    "playwright-report",
    "test-results",
    "artifacts",
    "secrets",
    "credentials",
    "customer-data",
    "reports",
}
MARKERS = set().union(*(a.files for a in ADAPTERS))


class UnsafePath(ValueError):
    pass


class Checkout:
    def __init__(self, path):
        self.base = path.resolve(strict=True)
        self.issues = set()
        self.remaining = 8 * 1024 * 1024

    def path(self, rel):
        p = self.base
        for name in Path(rel).parts:
            p = p / name
            if name in ("..", "/") or p.is_symlink():
                raise UnsafePath("Unsafe checkout path")
        return p

    def join(self, root, value):
        if not value or Path(value).is_absolute() or ".." in Path(value).parts:
            raise UnsafePath("Unsafe config path")
        relative = root / value
        self.path(relative)
        return PATH.validate_python(str(relative))

    def helpers(self, root, names):
        return [self.join(root, name) for name in names if self.path(root / name).exists()]

    def read(self, path):
        file = self.path(path)
        if not file.is_file() or file.stat().st_size > min(self.remaining, 512 * 1024):
            raise ValueError("Not a small configuration file")
        data = file.read_bytes()
        self.remaining -= len(data)
        return data.decode("utf-8-sig")

    def workflows(self):
        workflow_dir = Path(".github/workflows")
        names = []
        workdirs = set()
        folder = self.path(workflow_dir)
        if not folder.is_dir():
            return names, workdirs
        for file in sorted(folder.iterdir()):
            if file.suffix not in (".yml", ".yaml"):
                continue
            if len(names) >= 64:
                self.issues.add("scan_limit")
                break
            try:
                rel = workflow_dir / file.name
                raw = self.read(rel)
                names.append(WORKFLOW.validate_python(str(rel)))
                data = yaml.load(raw, Loader=yaml.BaseLoader)
                defaults = data.get("defaults", {}).get("run", {})
                for job in data["jobs"].values():
                    default = job.get("defaults", {}).get("run", {})
                    for step in job.get("steps", []):
                        if not re.search(
                            r"(?m)^\s*(?:(?:python3? -m )?pytest\b|(?:npx |pnpm )?playwright test\b)",
                            step.get("run", ""),
                        ):
                            continue
                        cwd = step.get(
                            "working-directory",
                            default.get("working-directory", defaults.get("working-directory")),
                        )
                        if cwd:
                            workdirs.add(self.join(Path("."), cwd))
            except (
                OSError,
                ValueError,
                KeyError,
                AttributeError,
                TypeError,
                RecursionError,
                yaml.YAMLError,
            ):
                self.issues.add("dynamic_workflow")
        return names, workdirs

    def candidates(self, allowed, workdirs):
        def unreadable(_error):
            self.issues.add("scan_failed")

        seen = set()
        for start in allowed:
            directory = self.path(start)
            if not directory.is_dir() or any(p.lower() in EXCLUDED for p in start.parts):
                raise ValueError("Invalid scan root")
            for current, dirs, files in os.walk(directory, followlinks=False, onerror=unreadable):
                root = Path(current).relative_to(self.base)
                if root in seen:
                    dirs.clear()
                    continue
                if len(seen) >= 10000:
                    self.issues.add("scan_limit")
                    return
                seen.add(root)
                dirs[:] = sorted(
                    d for d in dirs if not d.startswith(".") and d.lower() not in EXCLUDED
                )
                if (
                    MARKERS.intersection(files)
                    or str(root) in workdirs
                    or root == start
                    and root != Path(".")
                ):
                    yield root, set(files)


def detect(checkout, root, files, explicit):
    matches = []
    try:
        for adapter in ADAPTERS:
            if files & adapter.files:
                found = adapter.detect(checkout, root, files)
                if found:
                    matches.append(found)
        if len(matches) == 1:
            return matches[0]
        if not matches and not explicit:
            return None
        reason = "dynamic_config" if matches else "unsupported_framework"
    except UnsafePath:
        reason = "unsafe_path"
    except (
        OSError,
        configparser.Error,
        IndexError,
        TypeError,
        KeyError,
        AttributeError,
        RecursionError,
    ):
        reason = "invalid_config"
    except ValueError:
        reason = "dynamic_config"
    return DetectedRoot(
        root=str(root),
        workdir=str(root),
        framework="unknown",
        case_paths=[],
        discovery=[],
        issues=[reason],
    )


def scan(path, roots=None, config=None):
    checkout = Checkout(path)
    allowed = [Path(PATH.validate_python(p)) for p in roots or ["."]]
    found = {}
    workflows, workdirs = checkout.workflows()
    if config:
        file = Path(PATH.validate_python(config))
        if file.suffix != ".json":
            raise ValueError("Expected JSON configuration")
        for item in TypeAdapter(Roots).validate_json(checkout.read(file)):
            paths = [
                item.root,
                item.workdir,
                *item.case_paths,
                *item.helper_paths,
                *(r.path for r in item.reports),
            ]
            for value in paths:
                if not any(Path(value).is_relative_to(p) for p in allowed):
                    raise UnsafePath("Outside selected directories")
                checkout.path(value)
            if not all(checkout.path(p).is_dir() for p in [item.root, item.workdir]):
                raise ValueError("Missing test root or workdir")
            found[item.root] = DetectedRoot(**item.model_dump(), source="config")
    for root, files in checkout.candidates(allowed, workdirs):
        if str(root) in found:
            continue
        if len(found) >= 32:
            checkout.issues.add("scan_limit")
            break
        try:
            PATH.validate_python(str(root))
        except ValidationError:
            checkout.issues.add("unsafe_path")
            continue
        explicit = (roots and root in allowed) or str(root) in workdirs
        item = detect(checkout, root, files, explicit)
        if item:
            found[item.root] = item
    if not found:
        checkout.issues.add("unsupported_framework")
    return Description(
        version=1,
        roots=[found[k] for k in sorted(found)],
        workflows=workflows,
        issues=sorted(checkout.issues),
    )


def github_payload(path, description):
    env = os.environ
    ref = env["GITHUB_REF"]
    prefix = env["GITHUB_REPOSITORY"] + "/"
    workflow, _, trigger_ref = env["GITHUB_WORKFLOW_REF"].partition("@")
    if not ref.startswith("refs/heads/") or trigger_ref != ref or not workflow.startswith(prefix):
        raise ValueError("Not a branch workflow from this repository")
    head = subprocess.check_output(
        ["git", "-C", str(path), "rev-parse", "--verify", "HEAD"], text=True, timeout=10
    ).strip()
    if head != env["GITHUB_SHA"] or head != env["GITHUB_WORKFLOW_SHA"]:
        raise ValueError("Unexpected checkout or workflow SHA")
    return Inspection(
        github_id=env["GITHUB_REPOSITORY_ID"],
        branch=ref.removeprefix("refs/heads/"),
        workflow=workflow.removeprefix(prefix),
        event=env["GITHUB_EVENT_NAME"],
        commit_sha=head,
        run_number=int(env["GITHUB_RUN_NUMBER"]),
        attempt=int(env["GITHUB_RUN_ATTEMPT"]),
        description=description,
    )


def inspect(args):
    description = scan(args.checkout, args.root, args.config)
    print(json.dumps(description.model_dump(), ensure_ascii=False, indent=2))
    if args.upload is not None:
        from aitp_ci.cli import api

        if args.upload <= 0:
            raise ValueError("Invalid repository ID")
        payload = github_payload(args.checkout, description)
        api("POST", f"repositories/{args.upload}/inspect", json=payload.model_dump())
    return 0
