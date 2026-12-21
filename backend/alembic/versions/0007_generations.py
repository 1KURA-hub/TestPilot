"""Reviewed generation tasks and fenced runner leases."""

from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = depends_on = None


def upgrade():
    op.drop_constraint("token_scope", "api_tokens", type_="check")
    op.create_check_constraint(
        "token_scope",
        "api_tokens",
        "(repository_id IS NULL AND NOT scopes && ARRAY['ci:sync','ci:generate']::text[]) OR "
        "(repository_id IS NOT NULL AND scopes IN (ARRAY['ci:sync']::text[], ARRAY['ci:generate']::text[]))",
    )
    op.execute("""CREATE TABLE generations (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        version_id bigint UNIQUE NOT NULL REFERENCES scenario_versions ON DELETE CASCADE)""")
    op.execute("""CREATE TABLE generation_attempts (
        id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        generation_id bigint NOT NULL REFERENCES generations ON DELETE CASCADE,
        number integer NOT NULL CHECK(number > 0), status text NOT NULL,
        lease_hash text, expires_at timestamptz, deadline timestamptz,
        run_id bigint, evidence jsonb, UNIQUE(generation_id, number))""")


def downgrade():
    op.drop_table("generation_attempts")
    op.drop_table("generations")
    op.execute("DELETE FROM api_tokens WHERE 'ci:generate' = ANY(scopes)")
    op.drop_constraint("token_scope", "api_tokens", type_="check")
    op.create_check_constraint(
        "token_scope",
        "api_tokens",
        "(repository_id IS NULL AND NOT ('ci:sync' = ANY(scopes))) OR "
        "(repository_id IS NOT NULL AND scopes = ARRAY['ci:sync']::text[])",
    )
