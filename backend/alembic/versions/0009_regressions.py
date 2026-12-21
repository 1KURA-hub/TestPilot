"""Git change manifest and leased regression runs."""

from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE git_snapshots ADD COLUMN changes jsonb")
    op.execute("""CREATE TABLE git_regressions (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        repository_id bigint NOT NULL REFERENCES repositories ON DELETE CASCADE,
        snapshot_id bigint NOT NULL REFERENCES git_snapshots ON DELETE CASCADE,
        selection jsonb NOT NULL, status text NOT NULL, lease_hash text,
        expires_at timestamptz, source jsonb, group_id bigint REFERENCES build_groups)""")
    op.create_index("regression_repository", "git_regressions", ["repository_id", "id"])


def downgrade():
    op.drop_table("git_regressions")
    op.drop_column("git_snapshots", "changes")
