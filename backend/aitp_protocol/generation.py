"""Metadata only. No source, command, log or arbitrary URL fields."""

from typing import Annotated, Literal

from pydantic import Field

from .inspection import Branch, Closed, GithubID, Workflow
from .snapshot import SHA, Hash

Positive = Annotated[int, Field(gt=0, le=2**63 - 1)]
Count = Annotated[int, Field(ge=0, le=10**7)]
Phase = Literal[
    "generating", "collecting", "checking", "validating", "regression", "counterexample", "cleanup"
]


class Claim(Closed):
    github_id: GithubID
    workflow: Workflow
    branch: Branch
    event: Literal["workflow_dispatch", "push"]
    commit_sha: SHA
    run_id: Positive
    generation_id: Positive
    attempt: Positive


class Lease(Claim):
    lease: Hash


class Renewal(Lease):
    phase: Phase


class Cleanup(Closed):
    kind: str = Field(pattern=r"^[a-z][a-z0-9_]{0,39}$")
    resource_hash: Hash
    removed: bool
    residue: Literal["absent", "present", "unknown"]


class Check(Closed):
    exit_code: int = Field(ge=-255, le=255)
    collected: Count
    passed: Count
    skipped: Count
    retries: Count
    failure: Literal["setup", "assertion", "teardown", "runner", "interrupted"] | None

    def passed_all(self, expected):
        return (
            self.collected == expected > 0
            and self.passed == expected
            and not (self.skipped or self.retries or self.exit_code or self.failure)
        )


SymbolId = Annotated[str, Field(pattern=r"^[0-9]{1,19}-[a-f0-9]{64}$")]
Identifier = Annotated[str, Field(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,63}$")]
LiteralValue = (
    Annotated[str, Field(pattern=r"^[\p{L}\p{N}_ -]{0,100}$")]
    | Annotated[int, Field(ge=-2147483648, le=2147483647)]
)


class DiffSummary(Closed):
    fixture: Identifier
    method: Identifier
    parameters: list[Identifier] = Field(max_length=12)
    expected_status: int = Field(ge=100, le=599)
    selection: Literal["reviewed", "gateway"]


class PlaywrightIntent(Closed):
    framework: Literal["playwright"]
    entry: SymbolId
    fixture: SymbolId
    page: SymbolId
    component: SymbolId | None = None
    field: SymbolId | None = None
    method: SymbolId
    arguments: list[LiteralValue] = Field(max_length=12)
    expected: LiteralValue
    data_fixture: SymbolId | None = None
    track: SymbolId | None = None
    regression: SymbolId

    def selected(self):
        return [
            sid
            for sid in (
                self.entry,
                self.fixture,
                self.page,
                self.component,
                self.field,
                self.method,
                self.data_fixture,
                self.track,
            )
            if sid
        ]

    def summary(self):
        import json

        from .snapshot import digest

        return PlaywrightDiff(
            intent_sha256=digest(json.dumps(self.model_dump(), sort_keys=True)),
            method=self.method,
            tracked=bool(self.track),
        )


class PlaywrightDiff(Closed):
    intent_sha256: Hash
    method: SymbolId
    tracked: bool


class UIResult(Closed):
    phase: Literal["collecting", "validating", "regression", "counterexample"]
    report_sha256: Hash | None
    screenshot_sha256: Hash | None = None
    failure_step: (
        Literal["preview", "collection", "action", "assertion", "cleanup", "runner"] | None
    ) = None
    residue: Literal["absent", "present", "unknown"] | None = None


class Evidence(Closed):
    diff: DiffSummary | PlaywrightDiff | None = None
    ui_blocker: Literal["binding", "missing_residue_probe"] | None = None
    ui: list[UIResult] = Field(default_factory=list, max_length=6)
    candidate_sha256: Hash | None
    artifact_sha256: Hash | None
    added_lines: Count
    collection: Check | None
    project_exit_code: int | None
    targets: list[Check] = Field(max_length=3)
    regression: Check | None
    counterexample: Check | None
    interruption: Literal["runner", "interrupted", "timeout"] | None
    registered_count: Count
    cleanup: list[Cleanup] = Field(max_length=512)

    def verdict(self):
        if self.ui_blocker:
            return "blocked"
        if (
            isinstance(self.diff, PlaywrightDiff)
            and self.diff.tracked
            and any(x.residue != "absent" for x in self.ui if x.phase != "collecting")
        ):
            return "cleanup_blocked"
        checks = [self.collection, *self.targets, self.regression]
        if any(x and x.failure == "assertion" for x in checks):
            return "assertion_failed"
        if (
            not self.cleanup
            or len(self.cleanup) != self.registered_count
            or len({x.resource_hash for x in self.cleanup}) != self.registered_count
            or not all(x.removed and x.residue == "absent" for x in self.cleanup)
            or self.cleanup[-1].kind != "environment"
            or any(x.kind == "environment" for x in self.cleanup[:-1])
        ):
            return "cleanup_blocked"
        if self.interruption or any(
            x and x.failure in ("setup", "runner", "interrupted") for x in checks
        ):
            return "failed"
        if isinstance(self.diff, PlaywrightDiff):
            if (
                [x.phase for x in self.ui]
                != ["collecting", *["validating"] * 3, "regression", "counterexample"]
                or not all(x.report_sha256 for x in self.ui)
                or any(x.failure_step for x in self.ui[:-1])
                or self.ui[-1].failure_step != "assertion"
            ):
                return "blocked"
        elif self.ui:
            return "blocked"
        c, r, n = self.collection, self.regression, self.counterexample
        if not (
            self.diff
            and self.candidate_sha256
            and self.artifact_sha256
            and self.added_lines
            and c
            and c.collected == 1
            and not (c.failure or c.exit_code or c.skipped or c.retries or c.passed)
            and self.project_exit_code == 0
            and len(self.targets) == 3
            and all(x.passed_all(1) for x in self.targets)
            and r
            and r.passed_all(1)
            and n
            and n.exit_code == 1
            and n.failure == "assertion"
            and n.collected == 1
            and not (n.passed or n.skipped or n.retries)
        ):
            return "blocked"
        return "verified"


class Report(Lease):
    evidence: Evidence


class NativeIntent(Closed):
    fixture: SymbolId
    client: SymbolId
    method: SymbolId
    regression: SymbolId
    assertion: SymbolId | None = None
    receiver: Literal["fixture", "wrapper"]
    arguments: dict[Identifier, LiteralValue] = Field(max_length=12)
    expected_status: int = Field(ge=100, le=599)

    def selected(self):
        return [
            self.fixture,
            self.client,
            self.method,
            *([self.assertion] if self.assertion else []),
        ]


class ApprovedNative(Closed):
    intent: NativeIntent | PlaywrightIntent
    hashes: dict[SymbolId, Hash]
