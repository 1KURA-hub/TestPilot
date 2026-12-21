from datetime import datetime

from pgvector.sqlalchemy import Vector
from sqlalchemy import BigInteger, ForeignKey, Index, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Entity, cascade


class Snapshot(Entity):
    __tablename__ = "git_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "repository_id", "root", "pr_number", "workflow", "branch", "run_number", "attempt"
        ),
    )
    repository_id: Mapped[int] = cascade("repositories")
    root: Mapped[str]
    framework: Mapped[str]
    commit_sha: Mapped[str]
    pr_number: Mapped[int] = mapped_column(BigInteger)
    workflow: Mapped[str]
    branch: Mapped[str]
    run_number: Mapped[int] = mapped_column(BigInteger)
    attempt: Mapped[int] = mapped_column(BigInteger)
    total: Mapped[int]
    status: Mapped[str]
    issues: Mapped[list]
    changes: Mapped[dict | None]


class Batch(Entity):
    __tablename__ = "git_batches"
    __table_args__ = (UniqueConstraint("snapshot_id", "part"),)
    snapshot_id: Mapped[int] = cascade("git_snapshots")
    part: Mapped[int]
    digest: Mapped[str]
    items: Mapped[list]


class Note(Entity):
    __tablename__ = "git_notes"
    __table_args__ = (Index("git_note_symbol", "snapshot_id", "sid"),)
    snapshot_id: Mapped[int] = cascade("git_snapshots")
    sid: Mapped[str]
    author_id: Mapped[int] = cascade("users")
    content: Mapped[str]
    embedding: Mapped[list[float] | None] = mapped_column(Vector(1024))


class Scenario(Entity):
    __tablename__ = "scenarios"
    repository_id: Mapped[int] = cascade("repositories")
    snapshot_id: Mapped[int] = cascade("git_snapshots")
    request: Mapped[dict]


class ScenarioVersion(Entity):
    __tablename__ = "scenario_versions"
    __table_args__ = (UniqueConstraint("scenario_id", "version"),)
    scenario_id: Mapped[int] = cascade("scenarios")
    author_id: Mapped[int] = cascade("users")
    version: Mapped[int]
    action: Mapped[str]
    status: Mapped[str]
    evidence: Mapped[dict]


class Generation(Entity):
    __tablename__ = "generations"
    __table_args__ = (UniqueConstraint("version_id"),)
    version_id: Mapped[int] = cascade("scenario_versions")
    publication: Mapped[dict | None]


class GenerationAttempt(Entity):
    __tablename__ = "generation_attempts"
    __table_args__ = (UniqueConstraint("generation_id", "number"),)
    generation_id: Mapped[int] = cascade("generations")
    number: Mapped[int]
    status: Mapped[str]
    lease_hash: Mapped[str | None]
    expires_at: Mapped[datetime | None]
    deadline: Mapped[datetime | None]
    run_id: Mapped[int | None] = mapped_column(BigInteger)
    evidence: Mapped[dict | None]


class GitRegression(Entity):
    __tablename__ = "git_regressions"
    repository_id: Mapped[int] = cascade("repositories")
    snapshot_id: Mapped[int] = cascade("git_snapshots")
    selection: Mapped[dict]
    status: Mapped[str]
    lease_hash: Mapped[str | None]
    expires_at: Mapped[datetime | None]
    source: Mapped[dict | None]
    group_id: Mapped[int | None] = mapped_column(ForeignKey("build_groups.id"))
