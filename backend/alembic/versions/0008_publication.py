"""Repository-scoped publication and regression evidence."""

from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = depends_on = None


def scopes(names):
    values = ",".join(f"'{name}'" for name in names)
    choices = ",".join(f"ARRAY['{name}']::text[]" for name in names)
    op.drop_constraint("token_scope", "api_tokens", type_="check")
    op.create_check_constraint(
        "token_scope",
        "api_tokens",
        f"(repository_id IS NULL AND NOT scopes && ARRAY[{values}]::text[]) OR "
        f"(repository_id IS NOT NULL AND scopes IN ({choices}))",
    )


def upgrade():
    op.execute("ALTER TABLE generations ADD COLUMN publication jsonb")
    scopes(["ci:sync", "ci:generate", "ci:publish"])


def downgrade():
    op.execute("DELETE FROM api_tokens WHERE 'ci:publish' = ANY(scopes)")
    scopes(["ci:sync", "ci:generate"])
    op.drop_column("generations", "publication")
