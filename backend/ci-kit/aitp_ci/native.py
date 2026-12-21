"""Trusted runner only. Construct a single fixed status assertion, never splice source."""

import ast
import keyword
import os
import re
from dataclasses import dataclass
from fnmatch import fnmatchcase
from pathlib import Path

from aitp_protocol.generation import ApprovedNative, DiffSummary
from aitp_protocol.snapshot import digest

from .generation import RunnerLease
from .indexer import Index, dotted
from .llm_gateway import Gateway


def require(ok, message="Unverified native binding"):
    if not ok:
        raise ValueError(message)


def identifier(value):
    require(re.fullmatch("[A-Za-z][A-Za-z0-9_]*", value) and not keyword.iskeyword(value))
    return value


def only(items):
    values = list(items)
    require(len(values) == 1, "Missing or ambiguous definition")
    return values[0]


def bind(node, positional, keywords):
    args = node.args
    require(
        isinstance(node, ast.FunctionDef)
        and not node.decorator_list
        and not args.vararg
        and not args.kwarg
        and not args.posonlyargs
    )
    names = [a.arg for a in args.args]
    require(not positional or (len(names) >= positional and names[:1] == ["self"]))
    required = set(names[positional : len(names) - len(args.defaults)])
    required.update(k.arg for k, v in zip(args.kwonlyargs, args.kw_defaults) if v is None)
    require(
        required <= set(keywords) <= set(names[positional:] + [k.arg for k in args.kwonlyargs]),
        "Signature drift",
    )


def load(name):
    return ast.Name(id=identifier(name), ctx=ast.Load())


@dataclass(frozen=True)
class Candidate:
    target: Path
    regression: str
    source: str
    diff: DiffSummary

    @property
    def sha(self):
        return digest(self.source)


async def prepare(lease, checkout, config):
    require(isinstance(lease, RunnerLease), "Trusted lease required")
    task = lease.task
    require(
        task["id"] == lease._lease.generation_id
        and task["request"]["commit_sha"] == lease._lease.commit_sha
    )
    approval = task["approval"]
    ev = approval["evidence"]
    request = task["request"]
    require(
        approval["status"] == "confirmed"
        and approval["action"] == "confirm"
        and not task["stale"]
        and not ev["blockers"]
        and config.framework == request["framework"] == "pytest"
        and config.root == request["root"]
        and task["attempts"][-1]["status"] == "generating"
    )
    approved = ApprovedNative.model_validate(ev["native"])
    intent = approved.intent
    require(
        set(intent.selected()) <= set(ev["design"]["symbol_ids"])
        and [x["expected"] for x in ev["design"]["expectations"]] == [str(intent.expected_status)]
    )
    index = Index(checkout, config)
    symbols = index.build()
    target = Path(request["target_path"])
    work = Path(config.workdir)
    require(
        target.name not in {"conftest.py", "__init__.py", "setup.py"}
        and target.stem.isidentifier()
        and target.suffix == ".py"
        and target.is_relative_to(work)
        and any(target.is_relative_to(p) for p in config.case_paths)
        and any(fnmatchcase(target.name, p) for p in config.discovery)
        and not any(part.startswith(".") for part in target.parts)
        and index.checkout.path(target.parent).is_dir()
        and not index.checkout.path(target).exists(),
        "Expected a new discoverable file",
    )
    keys = {}
    for x in symbols:
        require(x.key not in keys)
        keys[x.key] = x
    prefix = str(task["snapshot_id"]) + "-"
    pinned = {}
    for sid, h in approved.hashes.items():
        x = keys.get(sid.removeprefix(prefix))
        require(
            sid.startswith(prefix) and x and x.content_hash == h and not x.unresolved,
            "Stale symbol",
        )
        if x.kind != "test":
            require(all(prefix + k in approved.hashes for k in x.dependencies))
        if x.kind == "fixture":
            require(
                Path(x.path).name == "conftest.py"
                and target.is_relative_to(x.scope)
                and x.fixture_scope in ("function", "module", "class", "session", "package")
            )
            visible = [
                s
                for s in symbols
                if s.kind == "fixture" and s.name == x.name and target.is_relative_to(s.scope)
            ]
            require(
                only(
                    s
                    for s in visible
                    if len(Path(s.scope).parts) == max(len(Path(v.scope).parts) for v in visible)
                )
                == x
            )
        pinned[sid] = x
    fixture, client, method, reg = (
        pinned[s] for s in (intent.fixture, intent.client, intent.method, intent.regression)
    )
    require(
        fixture.kind == "fixture"
        and client.kind in ("class", "client")
        and method.kind == "method"
        and method.path == client.path
        and reg.kind == "test"
        and not reg.parameterized
        and fixture.key in reg.dependencies
    )
    f = identifier(fixture.name)
    m = identifier(method.name.split(".")[-1])
    require(
        method.name == client.name + "." + m
        and f not in ("response", "ApprovedClient", "approved_assert")
    )

    def tree(s):
        return ast.parse(index.checkout.read(Path(s.path))).body

    def definition(s, body):
        return only(
            n
            for n in body
            if getattr(n, "lineno", None) == s.line
            and getattr(n, "name", None) == s.name.split(".")[-1]
        )

    cls = definition(client, tree(client))
    require(isinstance(cls, ast.ClassDef) and not cls.decorator_list)
    action = definition(method, cls.body)
    bind(action, 1, intent.arguments)
    regression = definition(reg, tree(reg))
    require(isinstance(regression, ast.FunctionDef) and f in [a.arg for a in regression.args.args])
    imports = []

    def module(s):
        parts = Path(s.path).relative_to(work).with_suffix("").parts
        require(parts and parts[-1] != "__init__")
        return ".".join(map(identifier, parts))

    def include(s, alias):
        imports.append(
            ast.ImportFrom(
                module=module(s), names=[ast.alias(name=identifier(s.name), asname=alias)], level=0
            )
        )

    def imported(s, body):
        return only(
            a.asname or a.name
            for n in body
            if isinstance(n, ast.ImportFrom) and not n.level and n.module == module(s)
            for a in n.names
            if a.name == s.name
        )

    receiver = load(f)
    calls = [
        n.func.value
        for n in ast.walk(regression)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == m
    ]
    if intent.receiver == "wrapper":
        init = only(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "__init__")
        bind(init, 2, {})
        alias = imported(client, tree(reg))
        require(
            any(
                isinstance(c, ast.Call)
                and dotted(c.func) == alias
                and len(c.args) == 1
                and dotted(c.args[0]) == f
                for c in calls
            )
        )
        include(client, "ApprovedClient")
        receiver = ast.Call(load("ApprovedClient"), [receiver], [])
    else:
        body = tree(fixture)
        func = definition(fixture, body)
        alias = imported(client, body)
        returned = only(n.value for n in ast.walk(func) if isinstance(n, (ast.Yield, ast.Return)))
        require(
            isinstance(returned, ast.Call)
            and dotted(returned.func) == alias
            and any(dotted(c) == f for c in calls)
        )
        require(client.key in fixture.dependencies)
        init = only(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == "__init__")
        require(
            all(k.arg for k in returned.keywords)
            and not any(isinstance(a, ast.Starred) for a in returned.args)
        )
        bind(init, 1 + len(returned.args), {k.arg for k in returned.keywords})
    call = ast.Call(
        ast.Attribute(receiver, m, ast.Load()),
        [],
        [ast.keyword(identifier(k), ast.Constant(v)) for k, v in intent.arguments.items()],
    )
    statements = [ast.Assign([ast.Name("response", ast.Store())], call)]
    status = ast.Constant(intent.expected_status)
    if intent.assertion:
        helper = pinned[intent.assertion]
        require(helper.kind == "function" and helper.name.startswith("assert_"))
        fn = definition(helper, tree(helper))
        bind(fn, 0, {"response", "expected_status"})
        require(any(isinstance(n, ast.Assert) for n in ast.walk(fn)))
        include(helper, "approved_assert")
        statements.append(
            ast.Expr(
                ast.Call(
                    load("approved_assert"),
                    [],
                    [
                        ast.keyword("response", load("response")),
                        ast.keyword("expected_status", status),
                    ],
                )
            )
        )
    statements.append(
        ast.Assert(
            ast.Compare(
                ast.Attribute(load("response"), "status_code", ast.Load()), [ast.Eq()], [status]
            )
        )
    )
    selection = "reviewed"
    if os.environ.get("AITP_LLM_API_KEY"):
        await Gateway().select_native(intent.selected(), len(intent.arguments) + 1)
        selection = "gateway"
    fn = ast.FunctionDef(
        name="test_reviewed_status",
        args=ast.arguments(
            posonlyargs=[], args=[ast.arg(arg=f)], kwonlyargs=[], kw_defaults=[], defaults=[]
        ),
        body=statements,
        decorator_list=[],
    )
    source = (
        ast.unparse(ast.fix_missing_locations(ast.Module(body=[*imports, fn], type_ignores=[])))
        + "\n"
    )
    return Candidate(
        target.relative_to(work),
        str(Path(reg.path).relative_to(work)) + "::" + identifier(reg.name),
        source,
        DiffSummary(
            fixture=f,
            method=m,
            parameters=list(intent.arguments),
            expected_status=intent.expected_status,
            selection=selection,
        ),
    )
