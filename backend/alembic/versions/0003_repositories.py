"""Repository bindings and opt-in, repository-scoped CI credentials."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "repositories",
        sa.Column("id", sa.BigInteger, primary_key=True),
        sa.Column(
            "project_id",
            sa.BigInteger,
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("github_id", sa.Text, nullable=False),
        sa.Column("full_name", sa.Text, nullable=False),
        sa.Column("default_branch", sa.Text, nullable=False),
        sa.Column("workflow", sa.Text, nullable=False),
        sa.Column("overrides", JSONB, nullable=False),
        sa.Column("inspection", JSONB),
        sa.Column("synced_at", sa.DateTime(timezone=True)),
        sa.Column("unbound_at", sa.DateTime(timezone=True)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("project_id", "id", name="repository_project_id"),
    )
    op.create_index(
        "active_repository",
        "repositories",
        ["project_id", "github_id"],
        unique=True,
        postgresql_where=sa.text("unbound_at IS NULL"),
    )
    op.add_column("api_tokens", sa.Column("repository_id", sa.BigInteger))
    op.create_foreign_key(
        "token_repository",
        "api_tokens",
        "repositories",
        ["project_id", "repository_id"],
        ["project_id", "id"],
        ondelete="CASCADE",
    )
    op.create_check_constraint(
        "token_scope",
        "api_tokens",
        "(repository_id IS NULL AND NOT ('ci:sync' = ANY(scopes))) OR "
        "(repository_id IS NOT NULL AND scopes = ARRAY['ci:sync']::text[])",
    )


def downgrade():
    op.execute("DELETE FROM api_tokens WHERE repository_id IS NOT NULL")
    op.drop_constraint("token_scope", "api_tokens", type_="check")
    op.drop_constraint("token_repository", "api_tokens", type_="foreignkey")
    op.drop_column("api_tokens", "repository_id")
    op.drop_table("repositories")
