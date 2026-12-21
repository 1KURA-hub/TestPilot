from datetime import datetime
from typing import Literal
from uuid import UUID

from aitp_protocol import Op, ScopedOp
from aitp_protocol.publication import RepairPublication
from pydantic import BaseModel, ConfigDict

from .dsl import CaseType, HttpSteps, UiSteps
from .platform import AiMeta, CaseIds, Category, Faults


class Options(BaseModel):
    heal_enabled: bool
    use_datasets: bool


class RunCases(CaseIds):
    options: Options
    environment_id: int | None = None


class RunSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    selection_id: int
    environment_id: int | None = None
    options: Options


class Accepted(BaseModel):
    run_id: int
    report_token: UUID


class Environment(BaseModel):
    environment: str | None = None
    faults: Faults
    spec_version: str


class Totals(BaseModel):
    flaky: int = 0
    quarantined_failed: int = 0
    total: int
    passed: int
    failed: int
    healed: int
    skipped: int
    p95_case_ms: int


class RunStats(Totals):
    duration_ms: int


class ReportRun(BaseModel):
    id: int
    trigger: Literal["manual", "regression", "eval", "ci", "schedule"]
    status: Literal["queued", "running", "passed", "failed", "error"]
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    env_snapshot: Environment


class Gate(BaseModel):
    should_fail: bool


class Triage(BaseModel):
    category: Literal[
        "passed",
        "skipped",
        "unknown",
        "flaky",
        "code_bug",
        "env_timeout",
        "script_outdated",
        "unexpected",
    ]
    repairable: bool


class BuildInfo(BaseModel):
    build_id: int
    repo: str
    branch: str
    commit_sha: str
    pr_number: int | None
    gate: Gate
    files: dict[str, str] = {}


class RepairEvidence(BaseModel):
    reason: str
    trace: list[str]
    scope: dict | None = None
    publication: RepairPublication | None = None
    before: str | None = None
    after: str | None = None


class AttemptInfo(BaseModel):
    id: int
    result_id: int
    layer: Literal["L1", "L2"]
    parent_id: int | None
    status: Literal["proposed", "abandoned", "verify_failed", "verified", "pr_opened"]
    ops: list[Op | ScopedOp]
    evidence: RepairEvidence
    usage: dict[str, int]
    verify: dict[str, bool | int | str | list[str]]
    pr_url: str | None
    diff: str
    created_at: datetime


class Run(ReportRun):
    ci: BuildInfo | None = None
    environment_id: int | None = None
    suite_id: int | None = None
    project_id: int
    case_ids: list[int]
    selection_id: int | None
    options: Options
    stats: RunStats | None
    report_token: UUID
    created_at: datetime


class Result(BaseModel):
    id: int
    case_id: int | None
    title: str
    case_type: CaseType | None
    category: Category | None
    triage: Triage | None = None
    retry_count: int = 0
    quarantined: bool = False
    test_key: str | None = None
    data_row: str | None
    status: Literal["passed", "failed", "healed", "error", "skipped"]
    duration_ms: int
    error_type: str | None
    error_message: str | None
    cluster_id: str | None
    screenshot: str | None


class Trace(BaseModel):
    error_type: str | None = None
    step: int
    req: dict
    resp: dict | None
    elapsed_ms: int


class Artifacts(BaseModel):
    screenshot: str | None
    dom_snapshot: str | None


class ResultDetail(Result):
    external_meta: dict | None = None
    case_version: int | None
    failed_step: int | None
    steps: HttpSteps | UiSteps | None
    http_trace: list[Trace]
    stack: str | None
    artifacts: Artifacts
    fingerprint: str | None


class ReportHeal(BaseModel):
    id: int
    case_id: int
    case_title: str
    step_index: int
    heal_type: Literal["locator", "field_drift"]
    before: dict
    after: dict
    confidence: float
    verify_status: Literal["passed", "failed"]
    decision: Literal["pending", "applied", "rejected"]


class Heal(ReportHeal):
    run_result_id: int
    run_id: int
    candidates: list[dict]
    reasoning: str
    decided_at: datetime | None


FailureCategory = Literal["code_bug", "env_timeout", "script_outdated", "unknown"]


class RelatedChunk(BaseModel):
    chunk_id: int
    title: str


class Cluster(BaseModel):
    cluster_id: str
    category: FailureCategory
    rule_category: FailureCategory
    llm_override: bool
    fingerprint: str
    root_result_id: int
    result_ids: list[int]
    downstream_result_ids: list[int]
    root_cause: str
    suggestion: str
    confidence: float
    related_chunks: list[RelatedChunk]
    kb_doc_id: int | None


class Summary(BaseModel):
    by_category: dict[FailureCategory, int]
    failed_total: int
    cluster_count: int
    noise_reduction: float


class Analysis(BaseModel):
    status: Literal["running", "done", "failed", "skipped"]
    clusters: list[Cluster]
    summary: Summary | None


class Reanalysis(Analysis):
    meta: AiMeta


class WriteInsight(BaseModel):
    edited_root_cause: str | None = None


class Insight(BaseModel):
    kb_doc_id: int


class Breakdown(BaseModel):
    total: int
    failed: int


class Overview(Totals):
    pass_rate: float
    pass_rate_after_heal: float
    by_type: dict[CaseType, Breakdown]
    by_category: dict[Category, Breakdown]


class TopReason(BaseModel):
    case_id: int
    title: str
    score: float
    reasons: list[str]


class ReportSelection(BaseModel):
    selection_id: int
    environment_id: int | None = None
    total_count: int
    selected_count: int
    compression_ratio: float
    breaking_changes: int
    top_changes: list[str]
    top_reasons: list[TopReason]


class AiUsage(BaseModel):
    calls: int
    prompt_tokens: int
    completion_tokens: int
    cache_hit_rate: float


class RunReport(BaseModel):
    ci: BuildInfo | None = None
    repairs: list[AttemptInfo] = []
    run: ReportRun
    overview: Overview
    selection: ReportSelection | None
    analysis: Analysis
    heals: list[ReportHeal]
    ai_usage: AiUsage
    results: list[Result]
    share_url: str
