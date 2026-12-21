"""Retire formal DSL assets. Restore the pre-upgrade backup for rollback."""

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = depends_on = None


def upgrade():
    op.execute("""CREATE TEMP TABLE formal_ids ON COMMIT DROP AS
        SELECT p.id FROM projects p JOIN users u ON p.owner_id=u.id
        WHERE NOT u.is_guest AND NOT p.is_template""")
    op.execute("""DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM test_runs WHERE project_id IN (SELECT id FROM formal_ids)
          AND ci_build_id IS NULL AND status IN ('queued','running')) THEN
          RAISE EXCEPTION 'Drain formal DSL runs before upgrading';
        END IF;
    END $$""")
    op.execute("""UPDATE run_results x SET case_id=NULL, case_version=NULL,
        external_meta=jsonb_build_object('title', c.title, 'origin', 'archived')
        FROM test_cases c JOIN formal_ids p ON p.id=c.project_id
        WHERE x.case_id=c.id""")
    op.execute("""UPDATE test_runs SET case_ids='{}'::bigint[], selection_id=NULL
        WHERE project_id IN (SELECT id FROM formal_ids) AND ci_build_id IS NULL""")
    for table in ("test_suites", "selections", "test_cases"):
        op.execute(f"DELETE FROM {table} WHERE project_id IN (SELECT id FROM formal_ids)")


def downgrade():
    raise RuntimeError("Restore the pre-0010 backup to recover deleted cases")
