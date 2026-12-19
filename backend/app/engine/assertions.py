import operator
import re

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError, ValidationError
from referencing import Registry
from referencing.exceptions import Unresolvable

from app.schemas.dsl import JsonPathAssertion, LatencyAssertion, SchemaAssertion, StatusAssertion


class PathMissing(ValueError):
    pass


class SpecMissing(ValueError):
    pass


def jsonpath(value, path):
    """Resolve a single value via property names, quoted keys and array indexes."""
    if not path.startswith("$"):
        raise PathMissing(f"Invalid JSONPath: {path}")
    pos = 1
    while pos < len(path):
        match = re.compile(r"""\.([\w-]+)|\[(\d+)\]|\['([^']+)'\]|\["([^"]+)"\]""").match(path, pos)
        if not match:
            raise PathMissing(f"Unsupported JSONPath: {path}")
        key = int(match[2]) if match[2] else match[1] or match[3] or match[4]
        try:
            value = value[key]
        except (IndexError, KeyError, TypeError) as exc:
            raise PathMissing(f"Path not found: {path}") from exc
        pos = match.end()
    return value


OPS = {"eq": operator.eq, "ne": operator.ne, "gt": operator.gt, "gte": operator.ge,
       "lt": operator.lt, "lte": operator.le, "contains": operator.contains}


def validate_schema(spec, ref, body):
    if not spec:
        raise SpecMissing("No API spec available for this project")
    # An empty registry forbids network retrieval, including nested external references.
    schema = {"components": spec.get("components", {}), "$ref": ref}
    try:
        Draft202012Validator(schema, registry=Registry()).validate(body)
    except ValidationError as exc:
        raise ValueError(f"Schema mismatch at {exc.json_path}: {exc.validator}") from exc
    except (Unresolvable, SchemaError, RecursionError, KeyError, TypeError) as exc:
        raise SpecMissing(f"Invalid or unresolved schema: {ref}") from exc


def check_assertion(check, response, elapsed, variables, spec):
    if isinstance(check, SchemaAssertion):
        validate_schema(spec, check.ref, response.json())
        return
    if isinstance(check, StatusAssertion):
        actual, op, expected = response.status_code, "eq", int(variables.render(check.eq))
    elif isinstance(check, JsonPathAssertion):
        actual = jsonpath(response.json(), check.expr)
        op, expected = check.op, variables.render(check.value)
    elif isinstance(check, LatencyAssertion):
        actual, op, expected = elapsed, check.op, check.value
    else:
        raise ValueError("Unsupported assertion")
    if not OPS[op](actual, expected):
        raise ValueError(f"{check.type} {getattr(check, 'expr', '')} expected {op} {expected!r}, got {actual!r}")
