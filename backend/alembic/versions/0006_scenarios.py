"""Versioned scenario reviews, independent of the DSL case library."""

from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = depends_on = None


def upgrade():
    op.execute("""CREATE TABLE scenarios (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        repository_id bigint NOT NULL REFERENCES repositories ON DELETE CASCADE,
        snapshot_id bigint NOT NULL REFERENCES git_snapshots ON DELETE CASCADE,
        request jsonb NOT NULL)""")
    op.execute("""CREATE TABLE scenario_versions (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        scenario_id bigint NOT NULL REFERENCES scenarios ON DELETE CASCADE,
        author_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
        version integer NOT NULL CHECK (version > 0), action text NOT NULL,
        status text NOT NULL, evidence jsonb NOT NULL, UNIQUE(scenario_id,version))""")


def downgrade():
    op.drop_table("scenario_versions")
    op.drop_table("scenarios")
