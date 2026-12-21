"""Immutable per-root engineering snapshots."""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = depends_on = None


def upgrade():
    op.execute("""CREATE TABLE git_snapshots (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        repository_id bigint NOT NULL REFERENCES repositories ON DELETE CASCADE,
        root text NOT NULL, framework text NOT NULL, commit_sha text NOT NULL,
        pr_number bigint NOT NULL, workflow text NOT NULL, branch text NOT NULL,
        run_number bigint NOT NULL, attempt bigint NOT NULL, total integer NOT NULL,
        status text NOT NULL, issues jsonb NOT NULL,
        UNIQUE(repository_id,root,pr_number,workflow,branch,run_number,attempt))""")
    op.execute("""CREATE TABLE git_batches (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        snapshot_id bigint NOT NULL REFERENCES git_snapshots ON DELETE CASCADE,
        part integer NOT NULL, digest text NOT NULL, items jsonb NOT NULL,
        UNIQUE(snapshot_id,part))""")
    op.execute("""CREATE TABLE git_notes (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        snapshot_id bigint NOT NULL REFERENCES git_snapshots ON DELETE CASCADE,
        sid text NOT NULL, author_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
        content text NOT NULL, embedding vector(1024))""")
    op.execute("CREATE INDEX git_note_symbol ON git_notes(snapshot_id,sid)")


def downgrade():
    for name in ("git_notes", "git_batches", "git_snapshots"):
        op.drop_table(name)
