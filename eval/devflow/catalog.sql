-- Export only code symbols and edges, never fixture data or raw reports.
WITH nodes AS (
 SELECT s.root, s.commit_sha, i->>'key' AS key, i->>'name' AS name,
        i->>'path' AS path, i->>'kind' AS kind, (i->>'line')::int AS line,
        jsonb_array_length(i->'instances') AS instances, i->'dependencies' AS deps
 FROM git_snapshots s JOIN git_batches b ON s.id=b.snapshot_id
 CROSS JOIN jsonb_array_elements(b.items) i
 WHERE s.repository_id=:repo_id AND s.status='published' AND s.pr_number=0 AND s.branch='main'
), numbered AS (
 SELECT *,row_number() OVER (ORDER BY root,path,line,key) AS id FROM nodes
)
SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'path',path,'kind',kind,
 'line',line,'instances',instances,'sha',commit_sha,'deps',ARRAY(
 SELECT n.id FROM numbered n WHERE n.root=r.root AND r.deps ? n.key ORDER BY n.id
)) ORDER BY id) FROM numbered r;
