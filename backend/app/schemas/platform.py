from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from .dsl import CaseType, HttpSteps, UiSteps

DocType = Literal["requirement", "openapi", "rule", "defect", "insight"]
Category = Literal["positive", "boundary", "negative", "auth"]
CaseStatus = Literal["draft", "active", "deprecated"]
Priority = Annotated[int, Field(ge=0, le=3)]
Strategy = Literal["boundary", "equivalence", "invalid", "linked"]


class User(BaseModel):
    id: int
    username: str
    is_guest: bool


class ProjectSettings(BaseModel):
    internal_target_base: str = Field(description="API 与 Worker 使用的沙箱地址")
    public_target_base: str = Field(description="浏览器经 Nginx 访问的沙箱地址")
    allowed_hosts: list[str] = ["target"]
    step_timeout_ms: int = 10000


class Guest(BaseModel):
    user: User
    project_id: int | None
    sandbox_id: str | None
    expires_at: datetime | None
    settings: ProjectSettings | None
    readonly: bool = False


class Quota(BaseModel):
    ai_remaining: int
    runs_remaining: int


class Me(BaseModel):
    project_id: int | None
    sandbox_id: str | None
    expires_at: datetime | None
    settings: ProjectSettings | None
    readonly: bool = False
    user: User
    quota: Quota
    llm_mode: Literal["live", "cache_only"]


class Faults(BaseModel):
    model_config = ConfigDict(extra="forbid")
    order_500: bool = False
    boundary_bug: bool = False
    latency_ms: int = Field(default=0, ge=0)
    contract_v2: bool = False
    ui_v2: bool = False


class Stats(BaseModel):
    queue_length: int
    ui_in_use: int
    ui_concurrency: int
    tokens_today: int
    online_guests: int


class AiMeta(BaseModel):
    cache_hit: bool
    tokens: int
    latency_ms: int


class UploadResult(BaseModel):
    doc_id: int
    chunks: int


class Document(BaseModel):
    id: int
    doc_type: DocType
    title: str
    source_name: str
    status: Literal["ready", "failed"]
    created_at: datetime
    meta: dict


class Search(BaseModel):
    query: str
    doc_types: list[DocType] | None = None
    top_k: int = Field(default=5, gt=0)


class Chunk(BaseModel):
    chunk_id: int
    doc_type: DocType
    title: str


class SearchHit(Chunk):
    content: str
    score: float


class Citation(Chunk):
    snippet: str


class LiveSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: Literal["target_live"]


class RawSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    raw: dict


class ImportedSpec(BaseModel):
    spec_id: int
    version: str
    is_new: bool


class Spec(BaseModel):
    id: int
    version: str
    source: Literal["upload", "target_live"]
    content_hash: str
    created_at: datetime


class GenerateCases(BaseModel):
    spec_id: int
    endpoint: str
    extra_requirement: str = ""
    categories: list[Category]
    count_per_category: int = Field(gt=0)


class CaseUpdate(BaseModel):
    title: str
    steps: HttpSteps | UiSteps
    priority: Priority
    tags: list[str]
    note: str | None = None


class Case(BaseModel):
    id: int
    project_id: int
    title: str
    case_type: CaseType
    category: Category
    priority: Priority
    status: CaseStatus
    steps: HttpSteps | UiSteps
    endpoint_refs: list[str]
    field_refs: list[str]
    tags: list[str]
    source: Literal["ai", "manual", "healed", "seed"]
    citations: list[Citation]
    version: int
    created_at: datetime
    updated_at: datetime


class GeneratedCases(BaseModel):
    cases: list[Case]
    meta: AiMeta


class CaseIds(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_ids: list[int] = Field(min_length=1)


class Revision(BaseModel):
    id: int
    case_id: int
    version: int
    steps: HttpSteps | UiSteps
    change_source: Literal["human", "heal", "ai_regen"]
    diff: dict | list
    note: str | None
    created_at: datetime


class GenerateDataset(BaseModel):
    strategies: list[Strategy]
    use_llm: bool


class Expectation(BaseModel):
    status: int


class DataRow(BaseModel):
    name: str
    category: Strategy
    values: dict
    expect: Expectation


class DatasetUpdate(BaseModel):
    rows: list[DataRow] = Field(min_length=1)


class Dataset(BaseModel):
    rows: list[DataRow]
    id: int
    case_id: int
    name: str
    strategy: dict


class GeneratedDataset(BaseModel):
    dataset: Dataset
    meta: AiMeta


class SelectCases(BaseModel):
    base_spec_id: int
    head: Literal["target_live"] | int
    change_summary: str
    budget_ratio: float = Field(ge=0, le=1)


class ContractChange(BaseModel):
    endpoint: str
    loc: Literal["req", "resp"]
    path: str
    kind: Literal["added", "removed", "type_changed", "rename"]
    required: bool | None = None
    rename_of: str | None = None
    rename_confidence: float | None = None


class ContractDiff(BaseModel):
    base: str
    head: str
    breaking: bool
    changes: list[ContractChange]


class Reason(BaseModel):
    factor: str
    detail: str
    weight: float


class SelectionItem(BaseModel):
    case_id: int
    score: float
    selected: bool
    reasons: list[Reason]


class Selection(BaseModel):
    id: int
    base_spec_id: int
    head_spec_id: int
    change_summary: str
    contract_diff: ContractDiff
    items: list[SelectionItem]
    total_count: int
    selected_count: int
    compression_ratio: float
