"""Extract names and edges, never source bodies or argument values."""

import ast
import json
import os
import re
import sys
from collections import defaultdict
from fnmatch import fnmatch
from pathlib import Path

import tree_sitter_typescript
from aitp_protocol.snapshot import Symbol, digest
from tree_sitter import Language, Parser

from .inspection import EXCLUDED, Checkout


def dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return (dotted(node.value) + "." + node.attr).strip(".")
    return ""


def lifecycle(calls, split):
    setup = []
    resources = []
    cleanup = []
    for pos, name in calls:
        if not name or not re.fullmatch(r"[\w.$]+", name):
            continue
        if pos > split:
            cleanup.append(name)
        elif re.search(
            "create|register|publish|track|factory|write_text|start|session|client",
            name,
            re.IGNORECASE,
        ):
            resources.append(name)
        elif split != float("inf"):
            setup.append(name)
    return {
        "setup": sorted(set(setup)),
        "resources": sorted(set(resources)),
        "cleanup": sorted(set(cleanup)),
    }


def nodes(n):
    yield n
    for child in n.named_children:
        yield from nodes(child)


def txt(n):
    return n.text.decode() if n else ""


def field(n, name):
    return n.child_by_field_name(name)


def ts_args(n):
    params = field(n, "parameters")
    if not params:
        return []
    return [
        txt(x)
        for p in params.named_children
        if (pattern := field(p, "pattern"))
        for x in nodes(pattern)
        if x.type in ("identifier", "shorthand_property_identifier_pattern")
    ]


class Index:
    def __init__(self, path, config):
        self.checkout = Checkout(path)
        self.root = Path(config.root)
        self.config = config
        self.records = []
        self.imports = defaultdict(dict)
        self.reexports = {}
        self.members = {}
        self.aliases = {}
        self.issues = []
        self.parser = Parser(Language(tree_sitter_typescript.language_typescript()))

    def add(self, path, line, kind, name, args, source, refs=(), **kw):
        symbol = Symbol(
            path=str(path),
            line=line,
            kind=kind,
            name=name,
            signature="(" + ", ".join(args) + ")",
            scope=str(path.parent if path.name == "conftest.py" else path),
            content_hash=digest(source),
            **kw,
        )
        self.records.append((symbol, set(refs)))
        return symbol

    def python(self, path, text, is_case):
        tree = ast.parse(text)
        self.local_names = {
            n.name
            for n in tree.body
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
        }
        for node in tree.body:
            if isinstance(node, ast.ImportFrom):
                for a in node.names:
                    self.imports[path][a.asname or a.name] = (
                        a.name,
                        (node.module or "").replace(".", "/") + ".py",
                    )
            if isinstance(node, ast.ClassDef):
                self.add(
                    path,
                    node.lineno,
                    "client" if node.name.endswith("Client") else "class",
                    node.name,
                    [],
                    ast.dump(node),
                )
                # A delegated transport call depends on the constructor binding,
                # not on a fictional method named Class.transport.get.
                self.injected = {
                    target.attr
                    for init in node.body
                    if isinstance(init, ast.FunctionDef) and init.name == "__init__"
                    for stmt in init.body
                    if isinstance(stmt, ast.Assign)
                    and isinstance(stmt.value, ast.Name)
                    and stmt.value.id in {a.arg for a in init.args.args[1:]}
                    for target in stmt.targets
                    if isinstance(target, ast.Attribute)
                    and dotted(target.value) == "self"
                }
                for method in node.body:
                    self.function(path, method, is_case, node.name + ".")
            self.function(path, node, is_case, "")

    def function(self, path, node, is_case, prefix):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return
        decorators = [
            dotted(d.func if isinstance(d, ast.Call) else d).split(".")[-1]
            for d in node.decorator_list
        ]
        kind = "method" if prefix else "function"
        name = prefix + node.name
        lifetime = None
        if "fixture" in decorators:
            kind = "fixture"
            lifetime = "function"
            for dec in node.decorator_list:
                for kw in getattr(dec, "keywords", []):
                    if kw.arg == "name" and isinstance(kw.value, ast.Constant):
                        name = kw.value.value
                    if kw.arg == "scope":
                        lifetime = (
                            kw.value.value
                            if isinstance(kw.value, ast.Constant)
                            else "unknown"
                        )
        elif (
            is_case
            and node.name.startswith("test")
            and (not prefix or prefix.startswith("Test"))
        ):
            kind = "test"
        args = [
            a.arg for a in node.args.posonlyargs + node.args.args + node.args.kwonlyargs
        ]
        refs = set(args) - {"self", "cls"} if kind in ("test", "fixture") else set()
        calls = []
        split = float("inf")
        for x in (x for stmt in node.body for x in ast.walk(stmt)):
            if isinstance(x, (ast.Yield, ast.YieldFrom)):
                split = x.lineno
            if isinstance(x, ast.Call):
                target = dotted(x.func)
                calls.append((x.lineno, target))
                first = target.split(".")[0]
                if first and (
                    first in self.imports[path]
                    or first.startswith("_")
                    or first[:1].isupper()
                    or first in self.local_names
                ):
                    refs.add(first)
                if target.startswith("self."):
                    parts = target.split(".")
                    if prefix and len(parts) == 3 and parts[1] in self.injected:
                        refs.add(prefix + "__init__")
                    else:
                        refs.add(prefix + target[5:])
        for dec in node.decorator_list:
            if (
                isinstance(dec, ast.Call)
                and dotted(dec.func).endswith("parametrize")
                and dec.args
                and isinstance(dec.args[0], ast.Constant)
            ):
                refs.difference_update(
                    str(dec.args[0].value).replace(" ", "").split(",")
                )
        self.add(
            path,
            node.lineno,
            kind,
            name,
            args,
            ast.dump(node),
            refs,
            fixture_scope=lifetime,
            parameterized="parametrize" in decorators,
            **lifecycle(calls, split),
        )

    def module(self, path, source):
        if source.startswith("."):
            return os.path.normpath(path.parent / source) + ".ts"
        for pattern, targets in self.aliases.items():
            if source.startswith(pattern.rstrip("*")) and len(targets) == 1:
                return (
                    str(
                        self.root
                        / targets[0].replace("*", source[len(pattern.rstrip("*")) :])
                    )
                    + ".ts"
                )
        return source

    def typescript(self, path, text, is_case):
        tree = self.parser.parse(text.encode()).root_node
        if tree.has_error:
            raise SyntaxError
        imports = self.imports[path]
        for n in nodes(tree):
            if n.type == "import_statement":
                module = self.module(path, txt(field(n, "source"))[1:-1])
                for part in nodes(n):
                    if part.type == "import_specifier":
                        name = txt(field(part, "name"))
                        imports[txt(field(part, "alias")) or name] = (name, module)
            if n.type == "export_statement" and not field(n, "source"):
                for part in nodes(n):
                    if part.type == "export_specifier":
                        local = txt(field(part, "name"))
                        if local in imports:
                            self.reexports[
                                str(path), txt(field(part, "alias")) or local
                            ] = imports[local]
            if n.type == "class_declaration":
                name = txt(field(n, "name"))
                kind = (
                    "page"
                    if name.endswith("Page")
                    else "component"
                    if "components" in path.parts
                    or name.endswith(("Card", "Modal", "Panel"))
                    else "class"
                )
                refs = set()
                for m in field(n, "body").named_children:
                    if m.type in ("method_definition", "public_field_definition"):
                        ident = txt(field(m, "name"))
                        if not re.fullmatch(r"[\w$]+", ident):
                            continue
                        qualified = name + "." + ident
                        if m.type == "public_field_definition" and field(m, "type"):
                            annotation = txt(field(m, "type")).lstrip(": ").strip()
                            if annotation in imports:
                                self.members[str(path), qualified] = imports[annotation]
                        refs.add(qualified)
                        self.ts_symbol(
                            path,
                            m,
                            "method" if m.type == "method_definition" else "locator",
                            qualified,
                            ts_args(m),
                        )
                self.add(path, n.start_point.row + 1, kind, name, [], txt(n), refs)
            if n.type == "function_declaration":
                self.ts_symbol(path, n, "function", txt(field(n, "name")), ts_args(n))
            if n.type != "call_expression":
                continue
            fn = txt(field(n, "function"))
            args = field(n, "arguments").named_children
            if (
                fn.endswith(".extend")
                and n.parent.type == "variable_declarator"
                and args
            ):
                name = txt(field(n.parent, "name"))
                refs = {fn.split(".")[0]}
                for pair in args[0].named_children:
                    if pair.type != "pair":
                        continue
                    fixture = txt(field(pair, "key"))
                    arrow = next(
                        (x for x in nodes(pair) if x.type == "arrow_function"), None
                    )
                    if arrow:
                        refs.add(fixture)
                        self.ts_symbol(
                            path,
                            arrow,
                            "fixture",
                            fixture,
                            [a for a in ts_args(arrow) if a != "use"],
                        )
                self.add(
                    path, n.start_point.row + 1, "custom_test", name, [], txt(n), refs
                )
            if (
                is_case
                and args
                and fn in imports
                and imports[fn][0].lower().endswith("test")
                and any(x.type == "arrow_function" for x in args)
            ):
                if args[0].type != "string":
                    self.issues.append(str(path))
                    continue
                arrow = next(x for x in args if x.type == "arrow_function")
                title = txt(args[0])[1:-1]
                parent = n.parent
                while parent:
                    if parent.type == "call_expression" and txt(
                        field(parent, "function")
                    ).endswith(".describe"):
                        title = (
                            txt(field(parent, "arguments").named_children[0])[1:-1]
                            + " / "
                            + title
                        )
                    parent = parent.parent
                if re.search(
                    r"(?i)bearer |password[=:]|token[=:]|[\w.+-]+@[\w.-]+|[a-z0-9_-]{40,}",
                    title,
                ):
                    title = "redacted-" + digest(title)[:16]
                self.ts_symbol(path, n, "test", title, ts_args(arrow), {fn})

    def ts_symbol(self, path, node, kind, name, args, refs=None):
        refs = set(refs or ())
        if kind in ("fixture", "test"):
            refs.update(args)
        calls = []
        split = float("inf")
        types = {}
        for child in nodes(node):
            if child.type == "new_expression":
                constructor = txt(field(child, "constructor"))
                if not re.fullmatch(r"[\w$]+", constructor):
                    self.issues.append(str(path))
                if re.fullmatch(r"[\w$]+", constructor):
                    refs.add(constructor)
                    if child.parent.type == "variable_declarator":
                        types[txt(field(child.parent, "name"))] = constructor
            if child.type != "call_expression":
                continue
            fn = txt(field(child, "function"))
            if not re.fullmatch(r"[\w.$]+", fn):
                if field(child, "function").type == "subscript_expression":
                    self.issues.append(str(path))
                continue
            first = fn.split(".")[0]
            if first in self.imports[path]:
                refs.add(first)
            if first in types:
                refs.add(types[first] + fn[len(first) :])
            if fn == "use":
                split = child.end_byte
            calls.append((child.start_byte, fn))
            if re.search(r"\.(locator|getBy\w+)$", fn):
                ident = f"{digest(name)[:16] if kind == 'test' else name}.locator{len(calls)}"
                self.add(
                    path,
                    child.start_point.row + 1,
                    "locator",
                    ident,
                    [fn.split(".")[-1]],
                    txt(child),
                )
                refs.add(ident)
        self.add(
            path,
            node.start_point.row + 1,
            kind,
            name,
            args,
            txt(node),
            refs,
            **lifecycle(calls, split),
        )

    def build(self):
        config = self.config
        ts = self.root / "tsconfig.json"
        if config.framework == "playwright" and self.checkout.path(ts).is_file():
            try:
                self.aliases = (
                    json.loads(self.checkout.read(ts))
                    .get("compilerOptions", {})
                    .get("paths", {})
                )
            except ValueError:
                self.issues.append(str(ts))
        files = set()
        for folder in config.case_paths + config.helper_paths:
            base = self.checkout.path(folder)
            if not base.exists():
                raise ValueError("Missing scope")
            if base.is_file():
                files.add(Path(folder))
                continue
            for current, dirs, names in os.walk(
                base, followlinks=False, onerror=self.fail
            ):
                dirs[:] = [
                    d
                    for d in dirs
                    if d.lower() not in EXCLUDED and not d.startswith(".")
                ]
                for name in names:
                    files.add(Path(current, name).relative_to(self.checkout.base))
        for path in sorted(files):
            if any(
                p.lower() in EXCLUDED or p.startswith(".") for p in path.parts
            ) or re.search("credential|secret|password", path.stem, re.IGNORECASE):
                continue
            py = config.framework == "pytest"
            if path.suffix not in ((".py",) if py else (".ts", ".mts", ".cts")):
                continue
            is_case = any(path.is_relative_to(p) for p in config.case_paths) and any(
                fnmatch(path.name, p) for p in config.discovery
            )
            (self.python if py else self.typescript)(
                path, self.checkout.read(path), is_case
            )
        self.resolve()
        return [s for s, _ in self.records]

    def fail(self, error):
        raise error

    def resolve(self):
        byname = defaultdict(list)
        for s, _ in self.records:
            byname[s.name].append(s)
        for s, refs in self.records:
            for ref in sorted(refs):
                alias, _, suffix = ref.partition(".")
                imported = self.imports[Path(s.path)].get(alias)
                if imported:
                    original, module = imported
                    imported = self.reexports.get((module, original), imported)
                    original, module = imported
                    if "." in suffix:
                        attr, method = suffix.split(".", 1)
                        nested = self.members.get((module, original + "." + attr))
                        if nested:
                            original, module = nested
                            suffix = method
                    candidates = [
                        v
                        for v in byname[original + ("." + suffix if suffix else "")]
                        if v.path == module or v.path.endswith("/" + module)
                    ]
                else:
                    candidates = [
                        v
                        for v in byname[ref]
                        if v.path == s.path
                        or (
                            v.kind == "fixture"
                            and (
                                v.path.endswith("/conftest.py")
                                or v.path == "conftest.py"
                            )
                            and Path(s.path).is_relative_to(v.scope)
                        )
                    ]
                    if not candidates and s.kind == "test" and s.path.endswith(".ts"):
                        candidates = [
                            v
                            for v in byname[ref]
                            if v.kind == "fixture"
                            and v.path
                            in {m for _, m in self.imports[Path(s.path)].values()}
                        ]
                    candidates = [v for v in candidates if v != s]
                    if candidates:
                        depth = max(len(v.scope) for v in candidates)
                        candidates = [v for v in candidates if len(v.scope) == depth]
                if len(candidates) == 1:
                    s.dependencies.append(candidates[0].key)
                elif (
                    not candidates
                    and s.path.endswith(".ts")
                    and (
                        (
                            not imported
                            and ref
                            in {"URL", "RegExp", "Promise", "Error", "AggregateError"}
                            and not byname.get(ref)
                        )
                        or imported == ("randomUUID", "node:crypto")
                        or (
                            imported
                            and imported[1] == "@playwright/test"
                            and imported[0] in {"test", "expect"}
                        )
                        or (
                            not imported
                            and s.kind in {"fixture", "test"}
                            and ref in {"page", "context", "request", "browser"}
                        )
                    )
                ) or (
                    not candidates
                    and s.path.endswith(".py")
                    and (
                        (ref == "tmp_path" and s.kind in {"fixture", "test"})
                        or (
                            imported
                            and imported[1].removesuffix(".py").split("/")[0]
                            in sys.stdlib_module_names
                        )
                    )
                ):
                    continue
                elif re.fullmatch(r"[\w.$-]+", ref):
                    s.unresolved.append(ref)
