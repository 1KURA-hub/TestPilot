"""Static adapters. Never resolve imports or evaluate repository expressions."""

import configparser
import json
import re
import shlex
import tomllib

import tree_sitter_typescript
from aitp_protocol.inspection import DetectedRoot, ReportLocation
from tree_sitter import Language, Parser


def values(raw):
    if isinstance(raw, str):
        return shlex.split(raw)
    if isinstance(raw, list) and all(isinstance(x, str) for x in raw):
        return raw
    raise ValueError("Expected literal list")


class PytestAdapter:
    files = frozenset({"pytest.ini", "pyproject.toml", "requirements.txt", "setup.cfg", "tox.ini"})

    def detect(self, checkout, root, files):
        ini = {}
        evidence = False
        if "requirements.txt" in files:
            requirements = checkout.read(root / "requirements.txt")
            evidence = bool(re.search(r"(?im)^\s*pytest(?=[=<>!~;\s\[]|$)", requirements))
        if "pyproject.toml" in files:
            package = tomllib.loads(checkout.read(root / "pyproject.toml"))
            pytest = package.get("tool", {}).get("pytest")
            if pytest is not None:
                evidence = True
                ini = pytest.get("ini_options", pytest)
            deps = package.get("project", {}).get("dependencies", [])
            evidence |= any(re.match(r"(?i)^pytest\b(?!-)", dep) for dep in deps)
        for filename in ("pytest.ini", "tox.ini", "setup.cfg"):
            if filename in files:
                config = configparser.ConfigParser(interpolation=None)
                config.read_string(checkout.read(root / filename))
                section = "tool:pytest" if filename == "setup.cfg" else "pytest"
                if section in config:
                    ini = config[section]
                    evidence = True
                    break
        if not evidence:
            return None
        reports = []
        args = values(ini.get("addopts", ""))
        for i, arg in enumerate(args):
            option, _, value = arg.partition("=")
            kind = {"--alluredir": "allure", "--junitxml": "junit", "--junit-xml": "junit"}.get(
                option
            )
            if kind:
                reports.append(
                    ReportLocation(format=kind, path=checkout.join(root, value or args[i + 1]))
                )
        return DetectedRoot(
            root=str(root),
            workdir=str(root),
            framework="pytest",
            case_paths=[checkout.join(root, p) for p in values(ini.get("testpaths", "."))],
            helper_paths=checkout.helpers(
                root, ("conftest.py", "fixtures", "clients", "helpers", "support", "lib")
            ),
            discovery=values(ini.get("python_files", "test_*.py *_test.py")),
            reports=reports,
        )


def children(node):
    return [item for item in node.named_children if item.type != "comment"]


def literal(node):
    if node.type != "string" or b"\\" in node.text:
        raise ValueError("Not a plain string")
    return node.text[1:-1].decode()


def fields(node):
    if node.type != "object":
        raise ValueError("Not a literal object")
    result = {}
    for pair in children(node):
        if pair.type != "pair":
            raise ValueError("Dynamic object")
        key = pair.child_by_field_name("key")
        name = literal(key) if key.type == "string" else key.text.decode()
        if key.type not in ("string", "property_identifier") or name in result:
            raise ValueError("Dynamic property")
        result[name] = pair.child_by_field_name("value")
    return result


def playwright_options(source):
    parser = Parser(Language(tree_sitter_typescript.language_typescript()))
    program = parser.parse(source.encode()).root_node
    if program.has_error:
        raise ValueError("Invalid TypeScript")
    for statement in children(program):
        if statement.type != "export_statement":
            continue
        obj = statement.child_by_field_name("value")
        if obj is None:
            continue
        if (
            obj.type == "call_expression"
            and obj.child_by_field_name("function").text == b"defineConfig"
        ):
            (obj,) = children(obj.child_by_field_name("arguments"))
        return fields(obj)
    raise ValueError("Dynamic export")


def reporters(node):
    if node.type == "string":
        yield literal(node), {}
        return
    if node.type != "array":
        raise ValueError("Dynamic reporter")
    for entry in children(node):
        if entry.type != "array":
            raise ValueError("Dynamic reporter")
        name, *options = children(entry)
        yield literal(name), fields(options[0]) if options else {}


class PlaywrightAdapter:
    configs = ("playwright.config.ts", "playwright.config.mts", "playwright.config.cts")
    files = frozenset({"package.json", *configs})

    def detect(self, checkout, root, files):
        config = next((file for file in self.configs if file in files), None)
        dependencies = {}
        if "package.json" in files:
            manifest = json.loads(checkout.read(root / "package.json"))
            dependencies = {
                **manifest.get("dependencies", {}),
                **manifest.get("devDependencies", {}),
            }
        if not config and "@playwright/test" not in dependencies:
            return None
        reports = []
        issues = set()
        if not config:
            issues.add("missing_config")
        options = playwright_options(checkout.read(root / config)) if config else {}
        test_dir = literal(options["testDir"]) if "testDir" in options else "."
        patterns = ["*.spec.ts", "*.test.ts"]
        if "testMatch" in options:
            match = options["testMatch"]
            patterns = (
                [literal(n) for n in children(match)] if match.type == "array" else [literal(match)]
            )
        if "projects" in options:
            projects = options["projects"]
            if projects.type != "array" or any(
                {"testDir", "testMatch", "reporter"} & fields(p).keys() for p in children(projects)
            ):
                issues.add("dynamic_config")
        if "reporter" in options:
            for name, opts in reporters(options["reporter"]):
                if name in ("list", "line", "dot", "github", "null"):
                    continue
                fmt = {
                    "html": "html",
                    "allure-playwright": "allure",
                    "json": "playwright-json",
                    "junit": "junit",
                }.get(name)
                if not fmt:
                    issues.add("dynamic_config")
                    continue
                key = "outputFolder" if name == "html" else "outputFile"
                if fmt == "allure":
                    key = "resultsDir" if "resultsDir" in opts else "outputFolder"
                location = (
                    literal(opts[key])
                    if key in opts
                    else {"html": "playwright-report", "allure": "allure-results"}.get(fmt)
                )
                if location:
                    reports.append(ReportLocation(format=fmt, path=checkout.join(root, location)))
        return DetectedRoot(
            root=str(root),
            workdir=str(root),
            framework="playwright",
            case_paths=[checkout.join(root, test_dir)],
            helper_paths=checkout.helpers(
                root, ("src", "fixtures", "pages", "support", "helpers", "lib")
            ),
            discovery=patterns,
            reports=reports,
            issues=sorted(issues),
        )


ADAPTERS = (PytestAdapter(), PlaywrightAdapter())
