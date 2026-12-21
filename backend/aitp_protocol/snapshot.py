from hashlib import sha256
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .inspection import Branch, Closed, GithubID, Relative, Workflow


def digest(value):
    return sha256(value.encode()).hexdigest()


Hash = Annotated[str, Field(pattern="^[a-f0-9]{64}$")]
Name = Annotated[str, Field(pattern=r"^[\w.$-]+$", max_length=240)]
Names = Annotated[list[Name], Field(max_length=128)]
SHA = Annotated[str, Field(pattern="^[a-f0-9]{40}$")]


class CleanupCheck(Closed):
    commit_sha: SHA
    content_hash: Hash
    run_number: int = Field(gt=0, le=2**63 - 1)
    attempt: int = Field(gt=0, le=2147483647)
    artifact_sha256: Hash
    result: Literal["verified", "residue", "failed"]


class Symbol(Closed):
    path: Relative
    line: int = Field(ge=1)
    kind: Literal[
        "test",
        "fixture",
        "client",
        "class",
        "method",
        "function",
        "page",
        "component",
        "locator",
        "custom_test",
    ]
    name: str = Field(min_length=1, max_length=300, pattern=r"^[^\x00-\x1f]+$")
    signature: str = Field(max_length=600, pattern=r"^[\w.$(), :*?\[\]-]*$")
    scope: Relative
    content_hash: Hash
    dependencies: list[Hash] = Field(default_factory=list, max_length=256)
    unresolved: Names = Field(default_factory=list)
    setup: Names = Field(default_factory=list)
    resources: Names = Field(default_factory=list)
    cleanup: Names = Field(default_factory=list)
    cleanup_check: CleanupCheck | None = None
    parameterized: bool = False
    fixture_scope: (
        Literal["function", "class", "module", "package", "session", "unknown"] | None
    ) = None
    instances: list[Hash] = Field(default_factory=list, max_length=1000)
    collected: bool = False

    @model_validator(mode="after")
    def validate_collection(self):
        if (
            (self.collected and self.kind != "test")
            or (self.instances and not self.collected)
            or len(set(self.instances)) != len(self.instances)
        ):
            raise ValueError("Inconsistent collection evidence")
        return self

    @property
    def key(self):
        return digest(f"{self.path}\0{self.kind}\0{self.name}")


class Changes(Closed):
    baseline: SHA
    paths: list[Relative] = Field(max_length=500)


class Upload(Closed):
    changes: Changes | None = None
    version: Literal[1]
    github_id: GithubID
    workflow: Workflow
    branch: Branch
    commit_sha: SHA
    pr_number: int = Field(default=0, ge=0, le=2147483647)
    run_number: int = Field(gt=0, le=2**63 - 1)
    attempt: int = Field(gt=0, le=2147483647)
    root: Relative
    framework: Literal["pytest", "playwright"]
    part: int = Field(ge=0)
    total: int = Field(ge=1, le=500)
    issues: list[Relative] = Field(default_factory=list, max_length=100)
    items: list[Symbol] = Field(max_length=100)

    @model_validator(mode="after")
    def valid(self):
        if self.part >= self.total or self.commit_sha == "0" * 40:
            raise ValueError("Invalid batch or commit")
        for item in self.items:
            proof = item.cleanup_check
            if proof and (
                proof.commit_sha,
                proof.content_hash,
                proof.run_number,
                proof.attempt,
            ) != (self.commit_sha, item.content_hash, self.run_number, self.attempt):
                raise ValueError("Stale cleanup proof")
        return self
