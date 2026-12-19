from datetime import datetime
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    ARRAY, CHAR, REAL, BigInteger, CheckConstraint, DateTime, ForeignKey, Index,
    SmallInteger, String, Text, UniqueConstraint, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map = {
        str: Text, datetime: DateTime(timezone=True), dict: JSONB,
        list: JSONB, list[str]: ARRAY(Text), list[int]: ARRAY(BigInteger),
    }
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())


class Entity(Base):
    __abstract__ = True
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, sort_order=-1)


def cascade(table: str):
    return mapped_column(BigInteger, ForeignKey(f"{table}.id", ondelete="CASCADE"))


def choices(column: str, values: str):
    return CheckConstraint(f"{column} IN {tuple(values.split())}", name=f"ck_{column}")


class ProjectEntity(Entity):
    __abstract__ = True
    project_id: Mapped[int] = cascade("projects")


class User(Entity):
    __tablename__ = "users"

    username: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str | None]
    is_guest: Mapped[bool]
    expires_at: Mapped[datetime | None]


class Project(Entity):
    __tablename__ = "projects"

    owner_id: Mapped[int] = cascade("users")
    name: Mapped[str]
    is_template: Mapped[bool] = mapped_column(server_default=text("false"))
    sandbox_id: Mapped[str] = mapped_column(String(12), unique=True)
    settings: Mapped[dict]


DOC_TYPES = "requirement openapi rule defect insight"


class KBDocument(ProjectEntity):
    __tablename__ = "kb_documents"
    __table_args__ = (choices("doc_type", DOC_TYPES), choices("status", "ready failed"))

    doc_type: Mapped[str]
    title: Mapped[str]
    source_name: Mapped[str]
    content_hash: Mapped[str] = mapped_column(CHAR(64))
    status: Mapped[str]
    meta: Mapped[dict]


class KBChunk(ProjectEntity):
    __tablename__ = "kb_chunks"
    __table_args__ = (
        choices("doc_type", DOC_TYPES),
        Index("ix_chunks_project_type", "project_id", "doc_type"),
        Index("ix_chunks_embedding", "embedding", postgresql_using="hnsw",
              postgresql_ops={"embedding": "vector_cosine_ops"}),
    )

    document_id: Mapped[int] = cascade("kb_documents")
    doc_type: Mapped[str]
    chunk_index: Mapped[int]
    content: Mapped[str]
    meta: Mapped[dict]
    embedding: Mapped[list[float]] = mapped_column(Vector(1024))


class ApiSpec(ProjectEntity):
    __tablename__ = "api_specs"
    __table_args__ = (
        choices("source", "upload target_live"),
        UniqueConstraint("project_id", "content_hash"),
    )

    version: Mapped[str]
    source: Mapped[str]
    raw: Mapped[dict]
    fields_flat: Mapped[list]
    content_hash: Mapped[str] = mapped_column(CHAR(64))


class TestCase(ProjectEntity):
    __tablename__ = "test_cases"
    __table_args__ = (
        choices("case_type", "api ui"),
        choices("category", "positive boundary negative auth"),
        CheckConstraint("priority BETWEEN 0 AND 3", name="ck_priority"),
        choices("status", "draft active deprecated"),
        choices("source", "ai manual healed seed"),
        *(Index(f"ix_cases_{key}", key, postgresql_using="gin")
          for key in ("endpoint_refs", "field_refs", "tags")),
    )

    title: Mapped[str]
    case_type: Mapped[str]
    category: Mapped[str]
    priority: Mapped[int] = mapped_column(SmallInteger)
    status: Mapped[str]
    steps: Mapped[list]
    endpoint_refs: Mapped[list[str]]
    field_refs: Mapped[list[str]]
    tags: Mapped[list[str]]
    source: Mapped[str]
    citations: Mapped[list]
    version: Mapped[int] = mapped_column(server_default="1")
    updated_at: Mapped[datetime] = mapped_column(server_default=func.now(), onupdate=func.now())


class CaseRevision(Entity):
    __tablename__ = "case_revisions"
    __table_args__ = (choices("change_source", "human heal ai_regen"),)

    case_id: Mapped[int] = cascade("test_cases")
    version: Mapped[int]
    steps: Mapped[list]
    change_source: Mapped[str]
    diff: Mapped[dict]
    note: Mapped[str | None]


class Dataset(Entity):
    __tablename__ = "datasets"

    case_id: Mapped[int] = cascade("test_cases")
    name: Mapped[str]
    rows: Mapped[list]
    strategy: Mapped[dict]


class TestRun(ProjectEntity):
    __tablename__ = "test_runs"
    __table_args__ = (
        choices("trigger", "manual regression eval"),
        choices("status", "queued running passed failed error"),
    )

    trigger: Mapped[str]
    selection_id: Mapped[int | None] = mapped_column(BigInteger)
    case_ids: Mapped[list[int]]
    status: Mapped[str]
    options: Mapped[dict]
    env_snapshot: Mapped[dict]
    stats: Mapped[dict | None]
    report_token: Mapped[UUID] = mapped_column(unique=True, server_default=func.gen_random_uuid())
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]


class RunResult(Entity):
    __tablename__ = "run_results"
    __table_args__ = (
        choices("status", "passed failed error healed skipped"),
        Index("ix_results_run", "run_id"),
        Index("ix_results_case_created", "case_id", text("created_at DESC")),
    )

    run_id: Mapped[int] = cascade("test_runs")
    case_id: Mapped[int] = mapped_column(BigInteger)
    case_version: Mapped[int]
    data_row: Mapped[str | None]
    status: Mapped[str]
    duration_ms: Mapped[int]
    failed_step: Mapped[int | None]
    error_type: Mapped[str | None]
    error_message: Mapped[str | None]
    stack: Mapped[str | None]
    http_trace: Mapped[list]
    artifacts: Mapped[dict]
    fingerprint: Mapped[str | None] = mapped_column(CHAR(16))


class HealRecord(Entity):
    __tablename__ = "heal_records"
    __table_args__ = (
        choices("heal_type", "locator field_drift"),
        choices("verify_status", "passed failed"),
        choices("decision", "pending applied rejected"),
    )

    run_result_id: Mapped[int] = cascade("run_results")
    run_id: Mapped[int] = mapped_column(BigInteger)
    case_id: Mapped[int] = mapped_column(BigInteger)
    step_index: Mapped[int]
    heal_type: Mapped[str]
    before: Mapped[dict]
    after: Mapped[dict]
    candidates: Mapped[list]
    reasoning: Mapped[str]
    confidence: Mapped[float] = mapped_column(REAL)
    verify_status: Mapped[str]
    decision: Mapped[str] = mapped_column(server_default="pending")
    decided_at: Mapped[datetime | None]


class Selection(ProjectEntity):
    __tablename__ = "selections"

    base_spec_id: Mapped[int] = mapped_column(BigInteger)
    head_spec_id: Mapped[int] = mapped_column(BigInteger)
    change_summary: Mapped[str]
    contract_diff: Mapped[dict]
    items: Mapped[list]
    total_count: Mapped[int]
    selected_count: Mapped[int]
    compression_ratio: Mapped[float] = mapped_column(REAL)


class FailureAnalysis(Entity):
    __tablename__ = "failure_analyses"
    __table_args__ = (choices("status", "running done failed skipped"),)

    run_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("test_runs.id", ondelete="CASCADE"), unique=True
    )
    status: Mapped[str]
    clusters: Mapped[list]
    summary: Mapped[dict]


PURPOSES = "casegen datagen heal analyze embed"


class LLMCall(ProjectEntity):
    __tablename__ = "llm_calls"
    __table_args__ = (choices("purpose", PURPOSES), choices("mode", "strict json_object"))

    user_id: Mapped[int] = mapped_column(BigInteger)
    run_id: Mapped[int | None] = mapped_column(BigInteger)
    purpose: Mapped[str]
    model: Mapped[str]
    prompt_tokens: Mapped[int]
    completion_tokens: Mapped[int]
    prompt_cache_hit_tokens: Mapped[int]
    latency_ms: Mapped[int]
    cache_hit: Mapped[bool]
    schema_valid: Mapped[bool | None]
    mode: Mapped[str | None]
    repair_retries: Mapped[int] = mapped_column(SmallInteger)
    error: Mapped[str | None]


class LLMCache(Base):
    __tablename__ = "llm_cache"
    __table_args__ = (choices("purpose", PURPOSES),)

    key: Mapped[str] = mapped_column(CHAR(64), primary_key=True)
    purpose: Mapped[str]
    response: Mapped[dict]
    hit_count: Mapped[int] = mapped_column(server_default="0")
