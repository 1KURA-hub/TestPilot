"""initial"""

from alembic import op
from pgvector.sqlalchemy import Vector
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table('llm_cache',
        sa.Column('key', sa.CHAR(length=64), nullable=False),
        sa.Column('purpose', sa.Text(), nullable=False),
        sa.Column('response', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('hit_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("purpose IN ('casegen', 'datagen', 'heal', 'analyze', 'embed')", name='ck_purpose'),
        sa.PrimaryKeyConstraint('key')
    )
    op.create_table('users',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('username', sa.Text(), nullable=False),
        sa.Column('password_hash', sa.Text(), nullable=True),
        sa.Column('is_guest', sa.Boolean(), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('username')
    )
    op.create_table('projects',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('owner_id', sa.BigInteger(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('is_template', sa.Boolean(), server_default=sa.text('false'), nullable=False),
        sa.Column('sandbox_id', sa.String(length=12), nullable=False),
        sa.Column('settings', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('sandbox_id')
    )
    op.create_table('api_specs',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('version', sa.Text(), nullable=False),
        sa.Column('source', sa.Text(), nullable=False),
        sa.Column('raw', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('fields_flat', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('content_hash', sa.CHAR(length=64), nullable=False),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("source IN ('upload', 'target_live')", name='ck_source'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('project_id', 'content_hash')
    )
    op.create_table('kb_documents',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('doc_type', sa.Text(), nullable=False),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('source_name', sa.Text(), nullable=False),
        sa.Column('content_hash', sa.CHAR(length=64), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('meta', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("doc_type IN ('requirement', 'openapi', 'rule', 'defect', 'insight')", name='ck_doc_type'),
        sa.CheckConstraint("status IN ('ready', 'failed')", name='ck_status'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_table('llm_calls',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('run_id', sa.BigInteger(), nullable=True),
        sa.Column('purpose', sa.Text(), nullable=False),
        sa.Column('model', sa.Text(), nullable=False),
        sa.Column('prompt_tokens', sa.Integer(), nullable=False),
        sa.Column('completion_tokens', sa.Integer(), nullable=False),
        sa.Column('prompt_cache_hit_tokens', sa.Integer(), nullable=False),
        sa.Column('latency_ms', sa.Integer(), nullable=False),
        sa.Column('cache_hit', sa.Boolean(), nullable=False),
        sa.Column('schema_valid', sa.Boolean(), nullable=True),
        sa.Column('mode', sa.Text(), nullable=True),
        sa.Column('repair_retries', sa.SmallInteger(), nullable=False),
        sa.Column('error', sa.Text(), nullable=True),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("mode IN ('strict', 'json_object')", name='ck_mode'),
        sa.CheckConstraint("purpose IN ('casegen', 'datagen', 'heal', 'analyze', 'embed')", name='ck_purpose'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_table('selections',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('base_spec_id', sa.BigInteger(), nullable=False),
        sa.Column('head_spec_id', sa.BigInteger(), nullable=False),
        sa.Column('change_summary', sa.Text(), nullable=False),
        sa.Column('contract_diff', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('items', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('total_count', sa.Integer(), nullable=False),
        sa.Column('selected_count', sa.Integer(), nullable=False),
        sa.Column('compression_ratio', sa.REAL(), nullable=False),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_table('test_cases',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('title', sa.Text(), nullable=False),
        sa.Column('case_type', sa.Text(), nullable=False),
        sa.Column('category', sa.Text(), nullable=False),
        sa.Column('priority', sa.SmallInteger(), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('steps', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('endpoint_refs', sa.ARRAY(sa.Text()), nullable=False),
        sa.Column('field_refs', sa.ARRAY(sa.Text()), nullable=False),
        sa.Column('tags', sa.ARRAY(sa.Text()), nullable=False),
        sa.Column('source', sa.Text(), nullable=False),
        sa.Column('citations', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('version', sa.Integer(), server_default='1', nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("case_type IN ('api', 'ui')", name='ck_case_type'),
        sa.CheckConstraint("category IN ('positive', 'boundary', 'negative', 'auth')", name='ck_category'),
        sa.CheckConstraint("source IN ('ai', 'manual', 'healed', 'seed')", name='ck_source'),
        sa.CheckConstraint("status IN ('draft', 'active', 'deprecated')", name='ck_status'),
        sa.CheckConstraint('priority BETWEEN 0 AND 3', name='ck_priority'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_cases_endpoint_refs', 'test_cases', ['endpoint_refs'], unique=False, postgresql_using='gin')
    op.create_index('ix_cases_field_refs', 'test_cases', ['field_refs'], unique=False, postgresql_using='gin')
    op.create_index('ix_cases_tags', 'test_cases', ['tags'], unique=False, postgresql_using='gin')
    op.create_table('test_runs',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('trigger', sa.Text(), nullable=False),
        sa.Column('selection_id', sa.BigInteger(), nullable=True),
        sa.Column('case_ids', sa.ARRAY(sa.BigInteger()), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('options', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('env_snapshot', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('stats', postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column('report_token', sa.Uuid(), server_default=sa.text('gen_random_uuid()'), nullable=False),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('finished_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("status IN ('queued', 'running', 'passed', 'failed', 'error')", name='ck_status'),
        sa.CheckConstraint("trigger IN ('manual', 'regression', 'eval')", name='ck_trigger'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('report_token')
    )
    op.create_table('case_revisions',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('case_id', sa.BigInteger(), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('steps', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('change_source', sa.Text(), nullable=False),
        sa.Column('diff', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('note', sa.Text(), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("change_source IN ('human', 'heal', 'ai_regen')", name='ck_change_source'),
        sa.ForeignKeyConstraint(['case_id'], ['test_cases.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_table('datasets',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('case_id', sa.BigInteger(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('rows', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('strategy', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['case_id'], ['test_cases.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_table('failure_analyses',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('run_id', sa.BigInteger(), nullable=False),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('clusters', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('summary', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("status IN ('running', 'done', 'failed', 'skipped')", name='ck_status'),
        sa.ForeignKeyConstraint(['run_id'], ['test_runs.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('run_id')
    )
    op.create_table('kb_chunks',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('document_id', sa.BigInteger(), nullable=False),
        sa.Column('doc_type', sa.Text(), nullable=False),
        sa.Column('chunk_index', sa.Integer(), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('meta', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('embedding', Vector(1024), nullable=False),
        sa.Column('project_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("doc_type IN ('requirement', 'openapi', 'rule', 'defect', 'insight')", name='ck_doc_type'),
        sa.ForeignKeyConstraint(['document_id'], ['kb_documents.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['project_id'], ['projects.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_chunks_embedding', 'kb_chunks', ['embedding'], unique=False, postgresql_using='hnsw', postgresql_ops={'embedding': 'vector_cosine_ops'})
    op.create_index('ix_chunks_project_type', 'kb_chunks', ['project_id', 'doc_type'], unique=False)
    op.create_table('run_results',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('run_id', sa.BigInteger(), nullable=False),
        sa.Column('case_id', sa.BigInteger(), nullable=False),
        sa.Column('case_version', sa.Integer(), nullable=False),
        sa.Column('data_row', sa.Text(), nullable=True),
        sa.Column('status', sa.Text(), nullable=False),
        sa.Column('duration_ms', sa.Integer(), nullable=False),
        sa.Column('failed_step', sa.Integer(), nullable=True),
        sa.Column('error_type', sa.Text(), nullable=True),
        sa.Column('error_message', sa.Text(), nullable=True),
        sa.Column('stack', sa.Text(), nullable=True),
        sa.Column('http_trace', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('artifacts', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('fingerprint', sa.CHAR(length=16), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("status IN ('passed', 'failed', 'error', 'healed', 'skipped')", name='ck_status'),
        sa.ForeignKeyConstraint(['run_id'], ['test_runs.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_results_case_created', 'run_results', ['case_id', sa.literal_column('created_at DESC')], unique=False)
    op.create_index('ix_results_run', 'run_results', ['run_id'], unique=False)
    op.create_table('heal_records',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('run_result_id', sa.BigInteger(), nullable=False),
        sa.Column('run_id', sa.BigInteger(), nullable=False),
        sa.Column('case_id', sa.BigInteger(), nullable=False),
        sa.Column('step_index', sa.Integer(), nullable=False),
        sa.Column('heal_type', sa.Text(), nullable=False),
        sa.Column('before', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('after', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('candidates', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('reasoning', sa.Text(), nullable=False),
        sa.Column('confidence', sa.REAL(), nullable=False),
        sa.Column('verify_status', sa.Text(), nullable=False),
        sa.Column('decision', sa.Text(), server_default='pending', nullable=False),
        sa.Column('decided_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("decision IN ('pending', 'applied', 'rejected')", name='ck_decision'),
        sa.CheckConstraint("heal_type IN ('locator', 'field_drift')", name='ck_heal_type'),
        sa.CheckConstraint("verify_status IN ('passed', 'failed')", name='ck_verify_status'),
        sa.ForeignKeyConstraint(['run_result_id'], ['run_results.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )


def downgrade():
    op.drop_table('heal_records')
    op.drop_index('ix_results_run', table_name='run_results')
    op.drop_index('ix_results_case_created', table_name='run_results')
    op.drop_table('run_results')
    op.drop_index('ix_chunks_project_type', table_name='kb_chunks')
    op.drop_index('ix_chunks_embedding', table_name='kb_chunks', postgresql_using='hnsw', postgresql_ops={'embedding': 'vector_cosine_ops'})
    op.drop_table('kb_chunks')
    op.drop_table('failure_analyses')
    op.drop_table('datasets')
    op.drop_table('case_revisions')
    op.drop_table('test_runs')
    op.drop_index('ix_cases_tags', table_name='test_cases', postgresql_using='gin')
    op.drop_index('ix_cases_field_refs', table_name='test_cases', postgresql_using='gin')
    op.drop_index('ix_cases_endpoint_refs', table_name='test_cases', postgresql_using='gin')
    op.drop_table('test_cases')
    op.drop_table('selections')
    op.drop_table('llm_calls')
    op.drop_table('kb_documents')
    op.drop_table('api_specs')
    op.drop_table('projects')
    op.drop_table('users')
    op.drop_table('llm_cache')
