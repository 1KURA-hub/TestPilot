"""v3_ci"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "api_tokens",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("prefix", sa.Text(), nullable=False),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("scopes", sa.ARRAY(sa.Text()), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_table(
        "ci_builds",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("repo", sa.Text(), nullable=False),
        sa.Column("branch", sa.Text(), nullable=False),
        sa.Column("commit_sha", sa.Text(), nullable=False),
        sa.Column("pr_number", sa.Integer(), nullable=True),
        sa.Column("external_run_id", sa.Text(), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("environment", sa.Text(), nullable=False),
        sa.Column("idempotency_key", sa.Text(), nullable=False),
        sa.Column("digest", sa.Text(), nullable=False),
        sa.Column("summary", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("gate", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("files", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "idempotency_key"),
    )
    op.create_table(
        "environments",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("base_url", sa.Text(), nullable=False),
        sa.Column("allowed_hosts", sa.ARRAY(sa.Text()), nullable=False),
        sa.Column("variables", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "name"),
    )
    op.create_index(
        "one_default",
        "environments",
        ["project_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    op.create_table(
        "notification_channels",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("url_enc", sa.Text(), nullable=False),
        sa.Column("secret_enc", sa.Text(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id"),
    )
    op.create_table(
        "test_flakiness",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("test_key", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("sample_size", sa.Integer(), nullable=False),
        sa.Column("flip_rate", sa.Float(), nullable=False),
        sa.Column("retry_pass_rate", sa.Float(), nullable=False),
        sa.Column("score", sa.Float(), nullable=False),
        sa.Column("quarantined", sa.Boolean(), nullable=False),
        sa.Column("source", sa.Text(), nullable=True),
        sa.Column("consecutive_passes", sa.Integer(), nullable=False),
        sa.Column("reset_after", sa.BigInteger(), nullable=False),
        sa.Column("isolated_at", sa.BigInteger(), nullable=False),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "test_key"),
    )
    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("channel_id", sa.BigInteger(), nullable=False),
        sa.Column("event_key", sa.Text(), nullable=False),
        sa.Column("payload", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column(
            "next_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(["channel_id"], ["notification_channels.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("channel_id", "event_key"),
    )
    op.create_index("ix_due", "notification_deliveries", ["status", "next_at"], unique=False)
    op.create_table(
        "test_suites",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("case_ids", sa.ARRAY(sa.BigInteger()), nullable=False),
        sa.Column("environment_id", sa.BigInteger(), nullable=False),
        sa.Column("schedule_cron", sa.Text(), nullable=True),
        sa.Column("schedule_tz", sa.Text(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["environment_id"],
            ["environments.id"],
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "name"),
    )
    op.create_table(
        "repair_attempts",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("build_id", sa.BigInteger(), nullable=False),
        sa.Column("result_id", sa.BigInteger(), nullable=False),
        sa.Column("layer", sa.Text(), nullable=False),
        sa.Column("parent_id", sa.BigInteger(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("ops", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("diff", sa.Text(), nullable=False),
        sa.Column("evidence", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("verify", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("usage", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("pr_url", sa.Text(), nullable=True),
        sa.Column("project_id", sa.BigInteger(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint("layer IN ('L1', 'L2')", name="ck_layer"),
        sa.CheckConstraint(
            "status IN ('proposed', 'verified', 'verify_failed', 'abandoned', 'pr_opened')",
            name="ck_status",
        ),
        sa.ForeignKeyConstraint(["build_id"], ["ci_builds.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(
            ["parent_id"],
            ["repair_attempts.id"],
        ),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["result_id"], ["run_results.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("result_id", "layer"),
    )
    op.execute("""INSERT INTO environments(project_id,name,base_url,allowed_hosts,variables,is_default)
      SELECT id,'default',settings->>'internal_target_base',
        ARRAY(SELECT jsonb_array_elements_text(settings->'allowed_hosts')), '[]',true FROM projects""")
    op.add_column("run_results", sa.Column("test_key", sa.Text(), nullable=True))
    op.execute("UPDATE run_results SET test_key = 'case:' || case_id")
    op.alter_column("run_results", "test_key", nullable=False)
    op.add_column(
        "run_results", sa.Column("retry_count", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column(
        "run_results",
        sa.Column("quarantined", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "run_results", sa.Column("triage", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
    )
    op.add_column(
        "run_results", sa.Column("external_meta", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
    )
    op.alter_column("run_results", "case_id", existing_type=sa.BIGINT(), nullable=True)
    op.alter_column("run_results", "case_version", existing_type=sa.INTEGER(), nullable=True)
    op.create_index("ix_test_key", "run_results", ["test_key", "id"], unique=False)
    op.add_column("test_runs", sa.Column("environment_id", sa.BigInteger(), nullable=True))
    op.add_column("test_runs", sa.Column("suite_id", sa.BigInteger(), nullable=True))
    op.add_column("test_runs", sa.Column("ci_build_id", sa.BigInteger(), nullable=True))
    op.add_column("test_runs", sa.Column("scheduled_for", sa.DateTime(timezone=True), nullable=True))
    op.add_column("test_runs", sa.Column("request_key", sa.Text(), nullable=True))
    op.create_unique_constraint("uq_suite_time", "test_runs", ["suite_id", "scheduled_for"])
    op.create_unique_constraint("uq_ci_build", "test_runs", ["ci_build_id"])
    op.create_unique_constraint("uq_request", "test_runs", ["project_id", "request_key"])
    op.create_foreign_key(
        "fk_suite", "test_runs", "test_suites", ["suite_id"], ["id"], ondelete="SET NULL"
    )
    op.create_foreign_key(
        "fk_build", "test_runs", "ci_builds", ["ci_build_id"], ["id"], ondelete="SET NULL"
    )
    op.create_foreign_key(
        "fk_env", "test_runs", "environments", ["environment_id"], ["id"], ondelete="SET NULL"
    )

    op.create_check_constraint(
        "ck_external_case",
        "run_results",
        "(case_id IS NULL) = (case_version IS NULL) AND (case_id IS NOT NULL OR external_meta IS NOT NULL)",
    )
    op.drop_constraint("ck_trigger", "test_runs")
    op.create_check_constraint(
        "ck_trigger", "test_runs", "trigger IN ('manual','regression','eval','ci','schedule')"
    )


def downgrade():
    if op.get_bind().scalar(
        sa.text("""SELECT EXISTS (
        SELECT 1 FROM test_runs WHERE trigger IN ('ci','schedule') UNION ALL
        SELECT 1 FROM environments WHERE name <> 'default' OR variables <> '[]' UNION ALL
        SELECT 1 FROM api_tokens UNION ALL SELECT 1 FROM test_suites UNION ALL
        SELECT 1 FROM notification_channels UNION ALL SELECT 1 FROM test_flakiness UNION ALL
        SELECT 1 FROM ci_builds)""")
    ):
        raise RuntimeError(
            "V3 data exists. Back up the database and restore the pre-V3 snapshot instead."
        )
    op.drop_constraint("ck_external_case", "run_results")
    op.drop_constraint("ck_trigger", "test_runs")
    op.create_check_constraint("ck_trigger", "test_runs", "trigger IN ('manual','regression','eval')")
    op.drop_constraint("fk_env", "test_runs", type_="foreignkey")
    op.drop_constraint("fk_build", "test_runs", type_="foreignkey")
    op.drop_constraint("fk_suite", "test_runs", type_="foreignkey")
    op.drop_constraint("uq_request", "test_runs", type_="unique")
    op.drop_constraint("uq_ci_build", "test_runs", type_="unique")
    op.drop_constraint("uq_suite_time", "test_runs", type_="unique")
    op.drop_column("test_runs", "request_key")
    op.drop_column("test_runs", "scheduled_for")
    op.drop_column("test_runs", "ci_build_id")
    op.drop_column("test_runs", "suite_id")
    op.drop_column("test_runs", "environment_id")
    op.drop_index("ix_test_key", table_name="run_results")
    op.alter_column("run_results", "case_version", existing_type=sa.INTEGER(), nullable=False)
    op.alter_column("run_results", "case_id", existing_type=sa.BIGINT(), nullable=False)
    op.drop_column("run_results", "external_meta")
    op.drop_column("run_results", "triage")
    op.drop_column("run_results", "quarantined")
    op.drop_column("run_results", "retry_count")
    op.drop_column("run_results", "test_key")
    op.drop_table("repair_attempts")
    op.drop_table("test_suites")
    op.drop_index("ix_due", table_name="notification_deliveries")
    op.drop_table("notification_deliveries")
    op.drop_table("test_flakiness")
    op.drop_table("notification_channels")
    op.drop_index("one_default", table_name="environments", postgresql_where=sa.text("is_default"))
    op.drop_table("environments")
    op.drop_table("ci_builds")
    op.drop_table("api_tokens")
