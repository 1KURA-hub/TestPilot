import re
from datetime import datetime
from typing import Annotated, Literal

from aitp_protocol.generation import ApprovedNative, NativeIntent, PlaywrightIntent
from aitp_protocol.inspection import Closed, Relative
from aitp_protocol.snapshot import SHA
from pydantic import AfterValidator, Field, model_validator

from app.schemas.platform import AiMeta


def prose(value):
    if re.search(
        r"(?i)[`{}\x00-\x1f]|=>|\w+\s*\([^)]*\)|(?:^|\s)(?:import|from \S+ import|def|class|assert|curl|function|const|let|return)\s|"
        r"\$\(|(?:password|secret|token|api[_-]?key)\s*[:=]|bearer\s+|-----BEGIN|[\w.+-]+@[\w.-]+",
        value,
    ):
        raise ValueError("Only non-sensitive, plain language intent is allowed")
    return value.strip()


Text = Annotated[str, Field(min_length=1, max_length=500, pattern=r"\S"), AfterValidator(prose)]
Sid = Annotated[str, Field(max_length=90, pattern=r"^[0-9]+-[a-f0-9]{64}$")]


class ScenarioExpectation(Closed):
    expected: Text
    source: str = Field(pattern=r"^(request|chunk:[0-9]+|note:[0-9]+)$", max_length=30)


class ScenarioDesign(Closed):
    goal: Text
    preconditions: list[Text] = Field(max_length=12)
    operation: Text
    condition: Text
    partition: Text
    expectations: list[ScenarioExpectation] = Field(max_length=12)
    symbol_ids: list[Sid] = Field(max_length=32)
    cleanup: Text
    gaps: list[Text] = Field(max_length=16)


class ScenarioInput(Closed):
    root: Relative
    framework: Literal["pytest", "playwright"]
    commit_sha: SHA
    target_path: Relative
    kind: Literal["requirement", "api", "change"]
    requirement: Text
    approved_refs: list[Annotated[str, Field(pattern=r"^(note|chunk):[0-9]{1,19}$")]] = Field(
        default_factory=list, max_length=10
    )


class ScenarioCreate(ScenarioInput):
    design: ScenarioDesign | None = None


class ScenarioReview(Closed):
    native: NativeIntent | PlaywrightIntent | None = None
    version: int = Field(ge=1)
    action: Literal["edit", "confirm", "reject", "duplicate"]
    design: ScenarioDesign | None = None
    duplicate_sid: Sid | None = None

    @model_validator(mode="after")
    def payload(self):
        if self.native and self.action != "confirm":
            raise ValueError("Native intent requires confirmation")
        if (self.action == "edit") != (self.design is not None) or (self.action == "duplicate") != (
            self.duplicate_sid is not None
        ):
            raise ValueError("Edit requires design, duplicate requires duplicate_sid")
        return self


class ScenarioReference(Closed):
    ref: str
    text: str
    origin: str
    sid: str | None = None
    source_url: str | None = None


class ScenarioMatch(Closed):
    sid: str
    name: str
    source_url: str
    matched: list[str]
    note_id: int | None


class ScenarioReuse(Closed):
    sid: str
    name: str
    kind: str
    path: str
    signature: str
    scope: str
    source_url: str
    dependency_ids: list[str]
    cleanup: list[str]
    cleanup_status: str


class ScenarioAssessment(Closed):
    native: ApprovedNative | None = None
    design: ScenarioDesign | None
    coverage: Literal["equivalent", "partial", "candidate", "insufficient"]
    confidence_reason: str
    matches: list[ScenarioMatch]
    references: list[ScenarioReference]
    symbols: list[ScenarioReuse]
    blockers: list[str]
    knowledge_digest: str
    duplicate_sid: str | None = None
    model_status: Literal["manual", "unavailable", "generated", "cache"]
    ai: AiMeta | None = None


class ScenarioRevision(Closed):
    version: int
    author_id: int
    created_at: datetime
    action: Literal["create", "edit", "confirm", "reject", "duplicate"]
    status: Literal["draft", "pending", "confirmed", "rejected", "duplicate"]
    evidence: ScenarioAssessment


class ScenarioDetail(Closed):
    id: int
    repository_id: int
    snapshot_id: int
    request: ScenarioInput
    stale: bool
    current: ScenarioRevision
    history: list[ScenarioRevision]
