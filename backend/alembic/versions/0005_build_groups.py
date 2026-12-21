"""Group CI jobs without duplicating V3 runs."""

from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = depends_on = None


def upgrade():
    op.execute("ALTER TABLE repositories ADD build_jobs jsonb NOT NULL DEFAULT '[]'")
    op.execute("""CREATE TABLE build_groups (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        project_id bigint NOT NULL REFERENCES projects ON DELETE CASCADE,
        repository_id bigint NOT NULL, repo text NOT NULL, branch text NOT NULL,
        commit_sha text NOT NULL, pr_number integer, external_run_id text NOT NULL,
        attempt integer NOT NULL, expected jsonb NOT NULL, conclusion jsonb,
        finalized_at timestamptz,
        FOREIGN KEY (project_id,repository_id) REFERENCES repositories(project_id,id) ON DELETE CASCADE,
        UNIQUE(project_id,repository_id,external_run_id,attempt),
        UNIQUE(project_id,id))""")
    op.execute("""ALTER TABLE ci_builds ADD group_id bigint, ADD job_key text, ADD job_meta jsonb,
        ADD FOREIGN KEY(project_id,group_id) REFERENCES build_groups(project_id,id) ON DELETE CASCADE,
        ADD UNIQUE(group_id,job_key),
        ADD CONSTRAINT grouped_job CHECK ((group_id IS NULL) = (job_key IS NULL)
            AND (group_id IS NULL) = (job_meta IS NULL))""")


def downgrade():
    op.execute(
        "ALTER TABLE ci_builds DROP COLUMN group_id, DROP COLUMN job_key, DROP COLUMN job_meta"
    )
    op.drop_table("build_groups")
    op.drop_column("repositories", "build_jobs")
