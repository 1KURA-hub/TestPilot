"""Attestations from the repository's protected publication workflow."""

from typing import Literal

from pydantic import Field

from .generation import Positive
from .inspection import Branch, Closed, GithubID, Relative, Workflow
from .snapshot import SHA, Hash


class PublicationSource(Closed):
    github_id: GithubID
    workflow: Workflow
    branch: Branch
    event: Literal["workflow_dispatch", "push"]
    commit_sha: SHA
    run_id: Positive
    run_number: Positive
    attempt: Positive
    action: Literal["publish", "observe"]


class PullEvent(PublicationSource):
    number: Positive
    head_branch: Branch
    head_sha: SHA
    candidate_sha256: Hash
    state: Literal["draft", "review", "rejected", "closed", "changed", "merged"]
    merge_sha: SHA | None = None
    group_id: Positive | None = None
    ancestry: Literal["identical", "ahead"] | None = None
    full_regression: bool = False


class Regression(Closed):
    group_id: int
    commit_sha: SHA
    outcome: Literal["missing", "uncollected", "skipped", "passed", "failed"]
    run_id: int | None = None
    result_id: int | None = None


class PublicationBase(Closed):
    project_id: int
    repository_id: int
    github_id: GithubID
    repo: str
    workflow: Workflow
    branch: Branch
    baseline: SHA
    candidate_sha256: Hash
    artifact_sha256: Hash
    approval_digest: Hash
    evidence_digest: Hash
    head_branch: Branch
    root: Relative
    workdir: Relative
    path: Relative
    name: str
    status: Literal[
        "requested",
        "draft",
        "review",
        "rejected",
        "closed",
        "changed",
        "merged",
        "admitted",
        "removed",
    ] = "requested"
    pr_url: str | None = None
    merge_sha: SHA | None = None
    sid: str | None = None
    test_id: Hash | None = None
    source_url: str | None = None
    events: list[PullEvent] = Field(default_factory=list)
    regressions: list[Regression] = Field(default_factory=list)


class Publication(PublicationBase):
    generation_id: int
    scenario_id: int
    version: int
    attempt: int


class RepairPublication(PublicationBase):
    repair_id: int
    test_path: Relative
    callers: list[Hash]
