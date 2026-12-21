"""Trusted CI adapters own resource operations. Never load handlers from the checkout."""

import re
import sqlite3
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from aitp_protocol.generation import Cleanup
from aitp_protocol.snapshot import digest


@dataclass(frozen=True)
class Adapter:
    create: Callable[[str], object]
    remove: Callable[[str], None]  # idempotent even after a partial create
    exists: Callable[[str], bool]


class Isolation:
    """Single writer. Keep the journal on private runner storage outside the sandbox."""

    def __init__(self, journal: Path, adapters: dict[str, Adapter]):
        if "environment" not in adapters or any(
            not re.fullmatch("[a-z][a-z0-9_]{0,39}", name) for name in adapters
        ):
            raise ValueError("Expected a disposable environment and named adapters")
        self.journal = journal.absolute()
        self.adapters = adapters
        self.cleanup: list[Cleanup] = []
        self.registered_count = 0
        self.active = False

    def __enter__(self):
        self.journal.touch(mode=0o600, exist_ok=False)
        with closing(sqlite3.connect(self.journal)) as db:
            db.execute("CREATE TABLE resources (kind TEXT NOT NULL, name TEXT UNIQUE NOT NULL)")
        self.namespace = "aitp_" + uuid4().hex
        self.active = True
        try:
            self.environment = self._create("environment", self.namespace)
        except BaseException:
            self.recover()
            raise
        return self

    def create(self, kind):
        if not self.active or kind == "environment" or kind not in self.adapters:
            raise ValueError("Resource unavailable")
        return self._create(kind, self.namespace + "_" + uuid4().hex)

    def _create(self, kind, name):
        # Commit before provisioning, including the window between allocation and return.
        with closing(sqlite3.connect(self.journal)) as db, db:
            if db.execute("SELECT count(*) FROM resources").fetchone()[0] >= 512:
                raise ValueError("Resource limit exceeded")
            db.execute("INSERT INTO resources VALUES (?, ?)", (kind, name))
        return self.adapters[kind].create(name)

    def recover(self):
        """Run after the writer stops, including from a separate always-run teardown job."""
        self.active = False
        with closing(sqlite3.connect(self.journal.as_uri() + "?mode=ro", uri=True)) as db:
            rows = db.execute("SELECT kind,name FROM resources ORDER BY rowid DESC").fetchall()
        if (
            not rows
            or rows[-1][0] != "environment"
            or not re.fullmatch("aitp_[a-f0-9]{32}", rows[-1][1])
        ):
            raise ValueError("Missing environment record")
        namespace = rows[-1][1]
        if any(
            kind == "environment" or not re.fullmatch(namespace + "_[a-f0-9]{32}", name)
            for kind, name in rows[:-1]
        ):
            raise ValueError("Invalid resource namespace")
        self.registered_count = len(rows)
        results = []
        for kind, name in rows:
            try:
                self.adapters[kind].remove(name)
                removed = True
            except Exception:  # noqa: BLE001 - preserve remaining cleanup after adapter errors
                removed = False
            try:
                exists = self.adapters[kind].exists(name)
            except Exception:  # noqa: BLE001 - preserve remaining cleanup after adapter errors
                exists = None
            residue = "absent" if exists is False else "present" if exists is True else "unknown"
            results.append(
                Cleanup(kind=kind, resource_hash=digest(name), removed=removed, residue=residue)
            )
        self.cleanup = results
        return results

    def __exit__(self, exc_type, exc, tb):
        self.recover()
        if exc_type is None and any(not x.removed or x.residue != "absent" for x in self.cleanup):
            raise RuntimeError("Isolation cleanup not verified")
