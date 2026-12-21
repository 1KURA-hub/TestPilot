from datetime import datetime
from uuid import UUID

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    ARRAY,
    CHAR,
    REAL,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    type_annotation_map = {
        str: Text,
        datetime: DateTime(timezone=True),
        dict: JSONB,
        list: JSONB,
        list[str]: ARRAY(Text),
        list[int]: ARRAY(BigInteger),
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
        Index(
            "ix_chunks_embedding",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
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
        *(
            Index(f"ix_cases_{key}", key, postgresql_using="gin")
            for key in ("endpoint_refs", "field_refs", "tags")
        ),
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
        choices("trigger", "manual regression eval ci schedule"),
        UniqueConstraint("suite_id", "scheduled_for"),
        UniqueConstraint("project_id", "request_key"),
        choices("status", "queued running passed failed error"),
    )

    environment_id: Mapped[int | None] = mapped_column(
        ForeignKey("environments.id", ondelete="SET NULL")
    )
    suite_id: Mapped[int | None] = mapped_column(ForeignKey("test_suites.id", ondelete="SET NULL"))
    ci_build_id: Mapped[int | None] = mapped_column(
        ForeignKey("ci_builds.id", ondelete="SET NULL"), unique=True
    )
    scheduled_for: Mapped[datetime | None]
    request_key: Mapped[str | None]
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
        CheckConstraint(
            "(case_id IS NULL) = (case_version IS NULL) AND (case_id IS NOT NULL OR external_meta IS NOT NULL)",
            name="ck_external_case",
        ),
        Index("ix_test_key", "test_key", "id"),
        Index("ix_results_run", "run_id"),
        Index("ix_results_case_created", "case_id", text("created_at DESC")),
    )

    run_id: Mapped[int] = cascade("test_runs")
    case_id: Mapped[int | None] = mapped_column(BigInteger)
    case_version: Mapped[int | None]
    test_key: Mapped[str] = mapped_column(
        default=lambda ctx: "case:" + str(ctx.get_current_parameters()["case_id"])
    )
    retry_count: Mapped[int] = mapped_column(server_default="0")
    quarantined: Mapped[bool] = mapped_column(server_default=text("false"))
    triage: Mapped[dict | None]
    external_meta: Mapped[dict | None]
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


class Environment(ProjectEntity):
    __tablename__ = "environments"
    __table_args__ = (
        UniqueConstraint("project_id", "name"),
        Index("one_default", "project_id", unique=True, postgresql_where=text("is_default")),
    )
    name: Mapped[str]
    base_url: Mapped[str]
    allowed_hosts: Mapped[list[str]]
    variables: Mapped[list]
    is_default: Mapped[bool]


class Repository(ProjectEntity):
    __tablename__ = "repositories"
    __table_args__ = (
        UniqueConstraint("project_id", "id", name="repository_project_id"),
        Index("active_repository", "project_id", "github_id", unique=True,
              postgresql_where=text("unbound_at IS NULL")),
    )
    github_id: Mapped[str]
    full_name: Mapped[str]
    default_branch: Mapped[str]
    workflow: Mapped[str]
    overrides: Mapped[list]
    build_jobs: Mapped[list] = mapped_column(server_default=text("'[]'"))
    inspection: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    synced_at: Mapped[datetime | None]
    unbound_at: Mapped[datetime | None]


class ApiToken(ProjectEntity):
    __tablename__ = "api_tokens"
    __table_args__ = (
        ForeignKeyConstraint(["project_id", "repository_id"], ["repositories.project_id", "repositories.id"],
                             name="token_repository", ondelete="CASCADE"),
        CheckConstraint("(repository_id IS NULL AND NOT scopes && ARRAY['ci:sync','ci:generate','ci:publish']::text[]) OR "
                        "(repository_id IS NOT NULL AND scopes IN (ARRAY['ci:sync']::text[], ARRAY['ci:generate']::text[], ARRAY['ci:publish']::text[]))", name="token_scope"),
    )
    repository_id: Mapped[int | None] = mapped_column(BigInteger)
    name: Mapped[str]
    prefix: Mapped[str]
    token_hash: Mapped[str] = mapped_column(unique=True)
    scopes: Mapped[list[str]]
    expires_at: Mapped[datetime | None]
    revoked_at: Mapped[datetime | None]
    last_used_at: Mapped[datetime | None]


class Suite(ProjectEntity):
    __tablename__ = "test_suites"
    __table_args__ = (UniqueConstraint("project_id", "name"),)
    name: Mapped[str]
    case_ids: Mapped[list[int]]
    environment_id: Mapped[int] = mapped_column(ForeignKey("environments.id"))
    schedule_cron: Mapped[str | None]
    schedule_tz: Mapped[str]
    enabled: Mapped[bool]
    next_run_at: Mapped[datetime | None]


class BuildGroup(ProjectEntity):
    __tablename__ = "build_groups"
    __table_args__ = (
        ForeignKeyConstraint(["project_id", "repository_id"], ["repositories.project_id", "repositories.id"],
                             ondelete="CASCADE"),
        UniqueConstraint("project_id", "repository_id", "external_run_id", "attempt"),
        UniqueConstraint("project_id", "id"),
    )
    repository_id: Mapped[int] = mapped_column(BigInteger)
    repo: Mapped[str]
    branch: Mapped[str]
    commit_sha: Mapped[str]
    pr_number: Mapped[int | None]
    external_run_id: Mapped[str]
    attempt: Mapped[int]
    expected: Mapped[list]
    conclusion: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    finalized_at: Mapped[datetime | None]


class Build(ProjectEntity):
    __tablename__ = "ci_builds"
    __table_args__ = (
        UniqueConstraint("project_id", "idempotency_key"),
        ForeignKeyConstraint(["project_id", "group_id"], ["build_groups.project_id", "build_groups.id"],
                             ondelete="CASCADE"),
        UniqueConstraint("group_id", "job_key"),
        CheckConstraint("(group_id IS NULL) = (job_key IS NULL) AND (group_id IS NULL) = (job_meta IS NULL)",
                        name="grouped_job"),
    )
    group_id: Mapped[int | None] = mapped_column(BigInteger)
    job_key: Mapped[str | None]
    job_meta: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    repo: Mapped[str]
    branch: Mapped[str]
    commit_sha: Mapped[str]
    pr_number: Mapped[int | None]
    external_run_id: Mapped[str]
    attempt: Mapped[int]
    environment: Mapped[str]
    idempotency_key: Mapped[str]
    digest: Mapped[str]
    summary: Mapped[dict]
    gate: Mapped[dict]
    files: Mapped[dict]


class Attempt(ProjectEntity):
    __tablename__ = "repair_attempts"
    __table_args__ = (
        UniqueConstraint("result_id", "layer"),
        choices("layer", "L1 L2"),
        choices("status", "proposed verified verify_failed abandoned pr_opened"),
    )
    build_id: Mapped[int] = cascade("ci_builds")
    result_id: Mapped[int] = cascade("run_results")
    layer: Mapped[str]
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("repair_attempts.id"))
    status: Mapped[str]
    ops: Mapped[list]
    diff: Mapped[str]
    evidence: Mapped[dict]
    verify: Mapped[dict]
    usage: Mapped[dict]
    pr_url: Mapped[str | None]


class Flakiness(ProjectEntity):
    __tablename__ = "test_flakiness"
    __table_args__ = (UniqueConstraint("project_id", "test_key"),)
    test_key: Mapped[str]
    title: Mapped[str]
    sample_size: Mapped[int] = mapped_column(default=0)
    flip_rate: Mapped[float] = mapped_column(default=0)
    retry_pass_rate: Mapped[float] = mapped_column(default=0)
    score: Mapped[float] = mapped_column(default=0)
    quarantined: Mapped[bool] = mapped_column(default=False)
    source: Mapped[str | None]
    consecutive_passes: Mapped[int] = mapped_column(default=0)
    reset_after: Mapped[int] = mapped_column(BigInteger, default=0)
    isolated_at: Mapped[int] = mapped_column(BigInteger, default=0)


class Channel(ProjectEntity):
    __tablename__ = "notification_channels"
    __table_args__ = (UniqueConstraint("project_id"),)
    url_enc: Mapped[str]
    secret_enc: Mapped[str]
    enabled: Mapped[bool]


class Delivery(ProjectEntity):
    __tablename__ = "notification_deliveries"
    __table_args__ = (UniqueConstraint("channel_id", "event_key"), Index("ix_due", "status", "next_at"))
    channel_id: Mapped[int] = cascade("notification_channels")
    event_key: Mapped[str]
    payload: Mapped[dict]
    status: Mapped[str] = mapped_column(default="pending")
    attempts: Mapped[int] = mapped_column(default=0)
    next_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_error: Mapped[str | None]
