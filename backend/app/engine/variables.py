import json
import random
import re
import time
from uuid import uuid4

TOKEN = re.compile(r"{{\s*([^{}]+?)\s*}}")
MISSING = object()


class MissingVariable(ValueError):
    pass


class Variables:
    def __init__(self, row, env):
        self.extracted = {}
        self.sources = {"data": row.get("values", {}), "expect": row.get("expect", {}), "env": env}

    def lookup(self, expression):
        key, _, default = expression.partition("|")
        key = key.strip()
        if key in self.extracted:
            return self.extracted[key]
        parts = key.split(".")
        value = self.extracted.get(parts[0], self.sources.get(parts[0], MISSING))
        for field in parts[1:]:
            value = value.get(field, MISSING) if isinstance(value, dict) else MISSING
        if value is not MISSING:
            return value
        if key == "$uuid":
            return str(uuid4())
        if key == "$timestamp":
            return int(time.time())
        if key == "$faker.phone":
            return f"1{random.randint(3, 9)}{random.randrange(10**9):09d}"
        match = re.fullmatch(r"\$randint\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)", key)
        if match:
            return random.randint(*map(int, match.groups()))
        if "|" in expression:
            try:
                return json.loads(default)
            except ValueError:
                return default
        raise MissingVariable(f"Missing variable: {key}")

    def render(self, value):
        if isinstance(value, dict):
            return {k: self.render(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.render(v) for v in value]
        if not isinstance(value, str):
            return value
        match = TOKEN.fullmatch(value)
        if match:
            return self.lookup(match[1])
        return TOKEN.sub(lambda m: str(self.lookup(m[1])), value)
