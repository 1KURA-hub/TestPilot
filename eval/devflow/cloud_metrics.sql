-- psql -XAt -v first_task=... -v last_task=... -v repo_id=... -f cloud_metrics.sql
-- Export only counts, Git identities and bounded validation evidence.
WITH tasks AS (
    SELECT g.id, g.status, g.group_id, g.snapshot_id,
           g.source->>'run_id' AS actions_run, g.selection->>'root' AS root,
           g.selection->>'commit_sha' AS commit_sha, g.selection->>'baseline' AS baseline,
           g.selection->'changes' AS changes, g.selection->'reasons' AS fallback,
           (g.selection->>'full')::boolean AS full_run,
           jsonb_array_length(g.selection->'tests') AS selected_definitions,
           (SELECT sum(jsonb_array_length(t->'instances'))
            FROM jsonb_array_elements(g.selection->'tests') t) AS selected_instances,
           (SELECT sum(jsonb_array_length(t->'instances'))
            FROM git_batches gb, jsonb_array_elements(gb.items) t
            WHERE gb.snapshot_id=g.snapshot_id AND t->>'kind'='test') AS total_instances,
           b.environment, r.id AS run_id, b.id AS build_id,
           (SELECT jsonb_object_agg(status,n) FROM
               (SELECT status, count(*) n FROM run_results WHERE run_id=r.id GROUP BY status) counts) AS results,
           (SELECT jsonb_agg(external_meta->>'instance' ORDER BY external_meta->>'instance')
            FROM run_results WHERE run_id=r.id AND external_meta->>'instance' IS NOT NULL) AS ui_instances,
           (SELECT jsonb_agg(DISTINCT why ORDER BY why) FROM jsonb_array_elements(g.selection->'tests') t,
               jsonb_array_elements_text(t->'reasons') why) AS selection_reasons,
           (SELECT count(*) FROM run_results WHERE run_id=r.id AND external_meta->'git_test' IS NOT NULL) AS git_linked,
           (SELECT sum(retry_count) FROM run_results WHERE run_id=r.id) AS retries,
           (SELECT sum(duration_ms) FROM run_results WHERE run_id=r.id) AS case_ms,
           (SELECT jsonb_agg(jsonb_build_object(
               'id',a.id,'layer',a.layer,'parent',a.parent_id,'status',a.status,
               'trace',a.evidence->'trace','usage',a.usage,'verify',a.verify,
               'operation',a.ops->0->>'op') ORDER BY a.id)
            FROM repair_attempts a WHERE a.build_id=b.id) AS repairs
    FROM git_regressions g
    LEFT JOIN ci_builds b ON b.group_id=g.group_id
    LEFT JOIN test_runs r ON r.ci_build_id=b.id
    WHERE g.repository_id=:repo_id AND g.id BETWEEN :first_task AND :last_task
)
SELECT jsonb_agg(to_jsonb(tasks) ORDER BY id) FROM tasks;
