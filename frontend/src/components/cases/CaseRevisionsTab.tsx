import { Collapse, Empty, Skeleton, Space, Timeline, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { apiClient, type ApiSchemas } from '../../api/client';
import { formatDateTime, REVISION_SOURCE_META } from './caseConstants';

type Revision = ApiSchemas['Revision'];

export interface CaseRevisionsTabProps {
  caseId: number;
  caseVersion: number;
}

interface JsonPatchOp {
  op?: string;
  path?: string;
  value?: unknown;
}

function isPatchArray(diff: Revision['diff']): diff is JsonPatchOp[] {
  return Array.isArray(diff);
}

function renderDiffSummary(diff: Revision['diff']) {
  if (isPatchArray(diff)) {
    if (diff.length === 0) {
      return (
        <Typography.Text style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          无步骤字段差异
        </Typography.Text>
      );
    }
    return (
      <Space direction="vertical" size={6} style={{ width: '100%' }}>
        {diff.map((entry, idx) => {
          const op = entry.op ?? 'replace';
          const path = entry.path ?? '/';
          const valueText =
            entry.value !== undefined
              ? typeof entry.value === 'string'
                ? entry.value
                : JSON.stringify(entry.value)
              : '';

          if (op === 'add') {
            return (
              <div key={idx} className="diff-line-add">
                + ADD {path}
                {valueText ? ` = ${valueText}` : ''}
              </div>
            );
          }
          if (op === 'remove') {
            return (
              <div key={idx} className="diff-line-del">
                - REMOVE {path}
              </div>
            );
          }
          return (
            <div
              key={idx}
              style={{
                padding: '3px 8px',
                borderRadius: 4,
                background: 'var(--accent-indigo-soft)',
                color: 'var(--accent-indigo-text)',
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                wordBreak: 'break-all',
              }}
            >
              ~ {op.toUpperCase()} {path}
              {valueText ? ` → ${valueText}` : ''}
            </div>
          );
        })}
      </Space>
    );
  }

  return (
    <pre className="aitp-code-block">{JSON.stringify(diff, null, 2)}</pre>
  );
}

export function CaseRevisionsTab({ caseId, caseVersion }: CaseRevisionsTabProps) {
  const [revisions, setRevisions] = useState<Revision[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/cases/{id}/revisions',
          { params: { path: { id: caseId } } },
        );
        if (!cancelled && response.ok && data) {
          setRevisions(data);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [caseId, caseVersion]);

  if (loading) {
    return <Skeleton active paragraph={{ rows: 5 }} />;
  }

  if (revisions.length === 0) {
    return (
      <Empty
        description="暂无历史修订记录（修改并保存用例后自动记录版本快照）"
        style={{ padding: '32px 0' }}
      />
    );
  }

  return (
    <Timeline
      items={revisions.map((rev) => {
        const sourceMeta = REVISION_SOURCE_META[rev.change_source] ?? {
          label: rev.change_source,
          pill: 'pill-info',
        };
        return {
          color:
            rev.change_source === 'heal'
              ? 'var(--heal-fg)'
              : rev.change_source === 'ai_regen'
                ? 'var(--accent-indigo)'
                : 'var(--pass-fg)',
          children: (
            <div className="aitp-step-card-box" style={{ marginTop: 0 }}>
              <Space size={8} wrap style={{ marginBottom: 6 }}>
                <span className="pill-indigo font-mono tabular-nums">
                  v{rev.version}
                </span>
                <span className={`${sourceMeta.pill} font-mono`}>
                  {sourceMeta.label}
                </span>
                <span
                  className="font-mono tabular-nums"
                  style={{ fontSize: 12, color: 'var(--text-muted)' }}
                >
                  {formatDateTime(rev.created_at)}
                </span>
              </Space>

              {rev.note ? (
                <Typography.Paragraph
                  style={{
                    marginBottom: 8,
                    fontSize: 13,
                    color: 'var(--text-primary)',
                  }}
                >
                  备注：{rev.note}
                </Typography.Paragraph>
              ) : null}

              <Collapse
                size="small"
                items={[
                  {
                    key: 'diff',
                    label: (
                      <span style={{ fontSize: 12.5 }}>
                        查看 Steps 变更摘要
                        {Array.isArray(rev.diff) ? `（${rev.diff.length} 项）` : ''}
                      </span>
                    ),
                    children: (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        <div>
                          <Typography.Text
                            style={{ fontSize: 12, color: 'var(--text-secondary)' }}
                          >
                            Diff 摘要
                          </Typography.Text>
                          <div style={{ marginTop: 6 }}>{renderDiffSummary(rev.diff)}</div>
                        </div>
                        <div>
                          <Typography.Text
                            style={{ fontSize: 12, color: 'var(--text-secondary)' }}
                          >
                            该版本 Steps 快照（修改前）
                          </Typography.Text>
                          <pre className="aitp-code-block">
                            {JSON.stringify(rev.steps, null, 2)}
                          </pre>
                        </div>
                      </Space>
                    ),
                  },
                ]}
              />
            </div>
          ),
        };
      })}
    />
  );
}
