import { Image } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { TASKS_PATH } from '../config/routes';
import type { ApiSchemas } from '../api/client';
import {
  ANCESTRY_LABEL,
  buildGithubActionsRunUrl,
  buildGithubCommitUrl,
  getLatestRegression,
  getPrNumber,
  PUBLICATION_STATUS_META,
  PULL_EVENT_STATE_LABEL,
  REGRESSION_OUTCOME_META,
} from './generations/publicationUtils';
import {
  describeRepairRefusal,
  isScopedOp,
  parseRepairScope,
  parseRepairVerify,
  type RepairPublication,
} from './repairUtils';
import { StudioIcon } from './StudioIcon';

type AttemptInfo = ApiSchemas['AttemptInfo'];
type Result = ApiSchemas['Result-Output'];

const STATUS_META: Record<AttemptInfo['status'], { label: string; cls: string }> = {
  proposed: { label: '候选已提出', cls: 'pill' },
  abandoned: { label: '已放弃（拒修）', cls: 'pill warn' },
  verify_failed: { label: '验证失败', cls: 'pill bad' },
  verified: { label: '已验证（未开 PR）', cls: 'pill ok' },
  pr_opened: { label: '已开 PR', cls: 'pill ok' },
};

function safePrUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function formatUsageNum(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '未知';
  return String(value);
}

function formatDurationMs(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '未知';
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function shortHash(value: string | null | undefined, len = 10): string {
  if (!value) return '--';
  return value.length > len ? `${value.slice(0, len)}…` : value;
}

function PrivateArtifactImage({
  runId,
  artifactId,
  label,
}: {
  runId: number;
  artifactId: string | null | undefined;
  label: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'missing' | 'loading' | 'ready' | 'expired' | 'forbidden' | 'error'>(
    artifactId ? 'loading' : 'missing',
  );
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!artifactId) {
      setUrl(null);
      setState('missing');
      return undefined;
    }

    const controller = new AbortController();
    let objectUrl: string | null = null;
    setState('loading');
    setUrl(null);

    void (async () => {
      try {
        const res = await fetch(
          `/api/v1/runs/${runId}/artifacts/${encodeURIComponent(artifactId)}`,
          { credentials: 'include', signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (res.status === 410) {
          setState('expired');
          return;
        }
        if (res.status === 403 || res.status === 401) {
          setState('forbidden');
          return;
        }
        if (res.status === 404) {
          setState('missing');
          return;
        }
        if (!res.ok) {
          setState('error');
          return;
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setState('ready');
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setState('error');
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [runId, artifactId, nonce]);

  return (
    <div
      style={{
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-inset)',
        borderRadius: 6,
        padding: 10,
      }}
    >
      <div className="between" style={{ marginBottom: 6 }}>
        <span className="sm sub">{label}</span>
        {artifactId ? (
          <span className="mono muted" style={{ fontSize: 11 }}>
            {artifactId.slice(0, 10)}
          </span>
        ) : null}
      </div>
      {state === 'missing' ? (
        <div className="sm muted">暂无截图附件</div>
      ) : state === 'loading' ? (
        <div className="sm muted">加载私有截图中...</div>
      ) : state === 'expired' ? (
        <div className="sm warn">截图附件已过期清理（410）</div>
      ) : state === 'forbidden' ? (
        <div className="sm bad">无权限查看此私有附件（403）</div>
      ) : state === 'error' ? (
        <div className="row" style={{ gap: 8 }}>
          <span className="sm bad">截图加载失败</span>
          <button type="button" className="btn mini" onClick={() => setNonce((v) => v + 1)}>
            重试
          </button>
        </div>
      ) : url ? (
        <Image
          src={url}
          alt={label}
          style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 4, objectFit: 'contain' }}
        />
      ) : null}
    </div>
  );
}

function SafeTextDiff({ diff }: { diff: string }) {
  if (!diff.trim()) {
    return <div className="sm muted">无源码差异（未生成补丁）</div>;
  }
  const lines = diff.split('\n');
  return (
    <pre
      className="font-mono"
      style={{
        margin: 0,
        padding: '10px 12px',
        background: 'var(--bg-inset)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 6,
        overflowX: 'auto',
        fontSize: 12,
        lineHeight: 1.6,
      }}
    >
      {lines.map((line, idx) => {
        let bg = 'transparent';
        let color = 'var(--text-primary)';
        if (line.startsWith('+') && !line.startsWith('+++')) {
          bg = 'var(--diff-add-bg)';
          color = 'var(--diff-add-fg)';
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          bg = 'var(--diff-del-bg)';
          color = 'var(--diff-del-fg)';
        } else if (line.startsWith('@@') || line.startsWith('+++') || line.startsWith('---')) {
          color = 'var(--text-muted)';
        }
        return (
          <div
            key={idx}
            style={{
              background: bg,
              color,
              padding: '0 6px',
              whiteSpace: 'pre',
              minHeight: '1.6em',
            }}
          >
            {line || ' '}
          </div>
        );
      })}
    </pre>
  );
}

function RepairPublicationSection({
  publication,
}: {
  publication: RepairPublication;
}) {
  const navigate = useNavigate();
  const statusMeta = PUBLICATION_STATUS_META[publication.status];
  const latestReg = getLatestRegression(publication);
  const prNumber = getPrNumber(publication);
  const safePr = safePrUrl(publication.pr_url);
  const safeSource = safePrUrl(publication.source_url);
  const safeMergeUrl = buildGithubCommitUrl(publication.repo, publication.merge_sha);
  const events = publication.events ?? [];
  const regressions = publication.regressions ?? [];

  return (
    <div
      data-testid={`repair-publication-${publication.repair_id}`}
      style={{
        marginTop: 10,
        padding: 12,
        borderRadius: 8,
        border: '1px solid var(--border-subtle)',
        background: 'var(--bg-inset)',
        display: 'grid',
        gap: 10,
      }}
    >
      <div className="between wrap" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <b className="sm">修复 PR 与回归入库</b>
          <span className={statusMeta.cls}>{statusMeta.label}</span>
          {prNumber ? <span className="pill font-mono">PR #{prNumber}</span> : null}
          <span className="pill font-mono">分支 {publication.head_branch}</span>
          <span className="pill font-mono">须覆盖 {publication.callers.length} 个调用方</span>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {safePr ? (
            <a
              href={safePr}
              target="_blank"
              rel="noopener noreferrer"
              className="link accent sm"
            >
              打开 PR
              <StudioIcon name="share" size={12} />
            </a>
          ) : null}
          {safeMergeUrl && publication.merge_sha ? (
            <a
              href={safeMergeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="link sm mono"
            >
              合并提交 {publication.merge_sha.slice(0, 7)}
              <StudioIcon name="share" size={12} />
            </a>
          ) : null}
          {safeSource ? (
            <a
              href={safeSource}
              target="_blank"
              rel="noopener noreferrer"
              className="link sm"
            >
              默认分支源码
              <StudioIcon name="share" size={12} />
            </a>
          ) : null}
        </div>
      </div>

      <div className="sm sub">
        {statusMeta.detail}（平台不提供自动合并；原失败构建记录保持不变，不会因后续修复 PR 或合并变绿。）
      </div>

      {latestReg ? (
        <div className="row wrap sm" style={{ gap: 8 }}>
          <span className="muted">最新回归结论：</span>
          <span className={REGRESSION_OUTCOME_META[latestReg.outcome].cls}>
            {REGRESSION_OUTCOME_META[latestReg.outcome].label}
          </span>
          <span className="font-mono muted">{latestReg.commit_sha.slice(0, 7)}</span>
          <button
            type="button"
            className="btn mini"
            onClick={() => navigate(`${TASKS_PATH}/${latestReg.group_id}`)}
          >
            测试任务 #{latestReg.group_id}
          </button>
          {latestReg.run_id ? (
            <button
              type="button"
              className="btn mini"
              onClick={() => navigate(`/runs/${latestReg.run_id}/report`)}
            >
              回归报告 #{latestReg.run_id}
            </button>
          ) : null}
        </div>
      ) : null}

      {events.length > 0 ? (
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="sm muted">PR 生命周期事件（{events.length}）</div>
          {events.map((ev, idx) => {
            const evMeta = PULL_EVENT_STATE_LABEL[ev.state];
            const actionsUrl = buildGithubActionsRunUrl(publication.repo, ev.run_id);
            return (
              <div
                key={`${ev.run_id}-${ev.attempt}-${idx}`}
                className="between wrap sm"
                style={{
                  gap: 8,
                  padding: '6px 8px',
                  borderRadius: 6,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-card)',
                }}
              >
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className={evMeta.cls}>{evMeta.label}</span>
                  <span className="font-mono muted">head {ev.head_sha.slice(0, 7)}</span>
                  {ev.merge_sha ? (
                    <span className="font-mono ok">merge {ev.merge_sha.slice(0, 7)}</span>
                  ) : null}
                  {ev.ancestry ? (
                    <span className="pill">{ANCESTRY_LABEL[ev.ancestry]}</span>
                  ) : null}
                  {ev.full_regression ? (
                    <span className="pill ok">全量回归</span>
                  ) : null}
                </div>
                <div className="row wrap" style={{ gap: 8 }}>
                  {ev.group_id ? (
                    <button
                      type="button"
                      className="btn mini"
                      onClick={() => navigate(`${TASKS_PATH}/${ev.group_id}`)}
                    >
                      测试任务 #{ev.group_id}
                    </button>
                  ) : null}
                  {actionsUrl ? (
                    <a
                      href={actionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="link sm"
                    >
                      Actions #{ev.run_number}
                      <StudioIcon name="share" size={11} />
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {regressions.length > 1 ? (
        <div style={{ display: 'grid', gap: 4 }}>
          <div className="sm muted">全部默认分支回归记录（{regressions.length}）</div>
          <div className="row wrap" style={{ gap: 6 }}>
            {regressions.map((reg, idx) => (
              <span key={`${reg.group_id}-${idx}`} className={REGRESSION_OUTCOME_META[reg.outcome].cls}>
                #{reg.group_id} · {REGRESSION_OUTCOME_META[reg.outcome].label} ({reg.commit_sha.slice(0, 7)})
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AttemptCard({
  runId,
  attempt,
  orphanL2,
  nested,
  onInspectSymbol,
}: {
  runId: number;
  attempt: AttemptInfo;
  orphanL2?: boolean;
  nested?: boolean;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}) {
  const [showCallers, setShowCallers] = useState(false);

  const statusMeta = STATUS_META[attempt.status] ?? { label: attempt.status, cls: 'pill' };
  const verify = parseRepairVerify(attempt.verify);
  const scope = parseRepairScope(attempt.evidence.scope);
  const publication = attempt.evidence.publication ?? null;
  const scopedOps = (attempt.ops ?? []).filter(isScopedOp);
  const hasVerify =
    verify.passed !== null ||
    verify.filePassed !== null ||
    verify.invariant !== null ||
    verify.covered !== null ||
    verify.clean !== null;
  const prUrl = safePrUrl(publication?.pr_url ?? attempt.pr_url);
  const usage = attempt.usage ?? {};

  const requiredInstances = scope?.kind === 'scoped' ? scope.instances : [];
  const coveredCount = verify.covered ? verify.covered.length : 0;
  const coverageComplete =
    scope?.kind === 'scoped'
      ? Boolean(
          verify.covered &&
            verify.covered.length === requiredInstances.length &&
            requiredInstances.every((id) => verify.covered!.includes(id)),
        )
      : null;

  const hasCleanupProof =
    verify.clean === true && Boolean(verify.cleanupSha256);

  const refusalMeta =
    scope?.kind === 'blocked'
      ? describeRepairRefusal(scope.blocked)
      : attempt.status === 'abandoned' || attempt.status === 'verify_failed'
        ? describeRepairRefusal(attempt.evidence.reason)
        : null;

  return (
    <div
      style={{
        marginLeft: nested ? 20 : 0,
        borderLeft: nested ? '2px solid var(--border-strong)' : 'none',
        paddingLeft: nested ? 14 : 0,
        paddingTop: nested ? 10 : 0,
      }}
    >
      <div
        data-testid={`repair-attempt-${attempt.id}`}
        style={{
          border: '1px solid var(--border-subtle)',
          borderRadius: 8,
          padding: 14,
          background: 'var(--bg-card)',
        }}
      >
        <div className="between wrap" style={{ gap: 8, marginBottom: 8 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="pill">{attempt.layer}</span>
            <span className={statusMeta.cls}>{statusMeta.label}</span>
            {scope?.kind === 'scoped' ? (
              <span className="pill">
                {scope.method ? `PO 方法修复：${scope.method}` : '直接定位器修复'}
              </span>
            ) : null}
            <span className="mono muted" style={{ fontSize: 11.5 }}>
              Attempt #{attempt.id}
            </span>
            {orphanL2 ? (
              <span className="pill warn">关联 L1 记录缺失（parent #{attempt.parent_id ?? '未知'}）</span>
            ) : null}
          </div>
          {prUrl ? (
            <a
              href={prUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="link accent sm"
            >
              查看修复 PR
              <StudioIcon name="share" size={13} />
            </a>
          ) : null}
        </div>

        <div className="sm" style={{ color: 'var(--text-primary)', marginBottom: 8 }}>
          <span className="muted">原因说明：</span>
          {attempt.evidence.reason || '未提供说明'}
        </div>

        {/* Refusal / Blocked Reason Callout */}
        {refusalMeta ? (
          <div
            data-testid={`repair-refusal-${attempt.id}`}
            style={{
              background:
                attempt.status === 'verify_failed' ? 'var(--fail-bg)' : 'var(--heal-bg)',
              border:
                attempt.status === 'verify_failed'
                  ? '1px solid var(--fail-border)'
                  : '1px solid var(--heal-border)',
              borderRadius: 6,
              padding: '8px 10px',
              marginBottom: 10,
              display: 'grid',
              gap: 4,
            }}
          >
            <div className="row wrap" style={{ gap: 8 }}>
              <span className={refusalMeta.cls}>{refusalMeta.label}</span>
              <span className="font-mono muted" style={{ fontSize: 11.5 }}>
                {refusalMeta.code}
              </span>
            </div>
            <div className="sm" style={{ color: 'var(--text-primary)' }}>
              {refusalMeta.detail}
            </div>
          </div>
        ) : null}

        {/* Failed test -> PO Definition Link & Affected Callers */}
        {scope?.kind === 'scoped' ? (
          <div
            data-testid={`repair-scope-${attempt.id}`}
            style={{
              background: 'var(--bg-inset)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 8,
              padding: '10px 12px',
              marginBottom: 10,
              display: 'grid',
              gap: 8,
            }}
          >
            <div className="between wrap" style={{ gap: 8 }}>
              <div className="row wrap sm" style={{ gap: 6 }}>
                <span className="muted">定位关联：</span>
                <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                  {scope.testPath} · {scope.name}
                </span>
                <StudioIcon name="arrow" size={13} />
                <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                  {scope.path}:{scope.line}
                  {scope.method ? ` (${scope.method})` : '（直接定位器）'}
                </span>
              </div>
              {onInspectSymbol ? (
                <button
                  type="button"
                  className="btn mini"
                  onClick={() => onInspectSymbol(scope.repositoryId, scope.symbol)}
                >
                  <StudioIcon name="nodes" size={13} />
                  查看 PO 符号定义
                </button>
              ) : null}
            </div>

            {scopedOps.length > 0 ? (
              <div className="row wrap sm" style={{ gap: 8 }}>
                <span className="muted">受限操作：</span>
                {scopedOps.map((op, idx) => (
                  <span key={`${op.symbol}-${idx}`} className="pill font-mono">
                    {op.op} · {op.strategy}={op.value}
                    {op.within ? ` within ${op.within}` : ''}
                  </span>
                ))}
              </div>
            ) : null}

            <div className="row wrap sm" style={{ gap: 8 }}>
              <span className="muted">影响范围：</span>
              <span className="pill font-mono">
                受影响调用方 {scope.callers.length} 个
              </span>
              <span className="pill font-mono">
                涉及文件 {scope.files.length} 个
              </span>
              <span className="pill font-mono">
                应测实例 {scope.instances.length} 个
              </span>
              <span
                className={
                  scope.cleanup === 'unknown' ? 'pill warn font-mono' : 'pill ok font-mono'
                }
              >
                清理策略：{scope.cleanup}
              </span>
              {scope.callers.length > 0 ? (
                <button
                  type="button"
                  className="link sm"
                  onClick={() => setShowCallers((v) => !v)}
                >
                  {showCallers ? '收起调用方明细' : '展开调用方与文件'}
                </button>
              ) : null}
            </div>

            {showCallers ? (
              <div style={{ display: 'grid', gap: 6, paddingTop: 4 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className="sm muted">受影响测试文件：</span>
                  {scope.files.map((f) => (
                    <span key={f} className="pill font-mono">
                      {f}
                    </span>
                  ))}
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  <span className="sm muted">受影响调用方 ID：</span>
                  {scope.callers.map((cid) => (
                    <span key={cid} className="pill font-mono">
                      {cid.slice(0, 12)}…
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {attempt.evidence.trace && attempt.evidence.trace.length > 0 ? (
          <div style={{ marginBottom: 10 }}>
            <div className="sm muted" style={{ marginBottom: 4 }}>
              推理与探索轨迹（{attempt.evidence.trace.length} 步）
            </div>
            <ul
              style={{
                margin: 0,
                paddingLeft: 18,
                color: 'var(--text-secondary)',
                fontSize: 12,
                lineHeight: 1.65,
              }}
            >
              {attempt.evidence.trace.map((step, idx) => (
                <li key={idx} className="font-mono" style={{ wordBreak: 'break-word' }}>
                  {step}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div style={{ marginBottom: 10 }}>
          <div className="sm muted" style={{ marginBottom: 4 }}>
            补丁差异（只读，CI 内验证后提交 Draft PR，不支持直接从平台写回）
          </div>
          <SafeTextDiff diff={attempt.diff} />
        </div>

        <div className="row wrap sm" style={{ gap: 14, marginBottom: 10 }}>
          <span className="muted">验证结论：</span>
          {hasVerify ? (
            <>
              <span>
                连续通过：
                <b className="mono">
                  {verify.passed !== null ? `${String(verify.passed)} / 3` : '未知'}
                </b>
              </span>
              <span>
                文件回归：
                <b
                  className={
                    verify.filePassed === true
                      ? 'ok'
                      : verify.filePassed === false
                        ? 'bad'
                        : 'muted'
                  }
                >
                  {verify.filePassed === true
                    ? '通过'
                    : verify.filePassed === false
                      ? '未通过'
                      : '未知'}
                </b>
              </span>
              <span>
                不变量护栏：
                <b
                  className={
                    verify.invariant === true
                      ? 'ok'
                      : verify.invariant === false
                        ? 'bad'
                        : 'muted'
                  }
                >
                  {verify.invariant === true
                    ? '通过'
                    : verify.invariant === false
                      ? '违背'
                      : '未知'}
                </b>
              </span>
              {scope?.kind === 'scoped' ? (
                <>
                  <span>
                    调用方覆盖：
                    <span className={coverageComplete ? 'pill ok font-mono' : 'pill bad font-mono'}>
                      {coveredCount} / {requiredInstances.length}
                      {coverageComplete ? ' 完整' : '（漏跑，阻断 PR）'}
                    </span>
                  </span>
                  <span>
                    清理证明：
                    <span className={hasCleanupProof ? 'pill ok font-mono' : 'pill bad font-mono'}>
                      {hasCleanupProof
                        ? `清理已验证 ${shortHash(verify.cleanupSha256, 8)}`
                        : '缺少清理证明或存在残留（阻断 PR）'}
                    </span>
                  </span>
                </>
              ) : null}
            </>
          ) : (
            <span className="muted">尚未验证</span>
          )}
        </div>

        <div
          className="row wrap sm"
          style={{
            gap: 14,
            padding: '8px 10px',
            borderRadius: 6,
            background: 'var(--bg-inset)',
            border: '1px solid var(--border-subtle)',
            marginBottom: attempt.evidence.before || attempt.evidence.after || publication ? 10 : 0,
          }}
        >
          <span className="muted">本层用量（独立统计）：</span>
          <span>
            工具步数 <b className="mono">{formatUsageNum(usage.tool_steps)}</b>
          </span>
          <span>
            耗时 <b className="mono">{formatDurationMs(usage.duration_ms)}</b>
          </span>
          <span>
            输入 Token <b className="mono">{formatUsageNum(usage.prompt_tokens)}</b>
          </span>
          <span>
            输出 Token <b className="mono">{formatUsageNum(usage.completion_tokens)}</b>
          </span>
        </div>

        {attempt.evidence.before || attempt.evidence.after ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 10,
              marginTop: 10,
            }}
          >
            <PrivateArtifactImage
              runId={runId}
              artifactId={attempt.evidence.before}
              label="修复前截图（before）"
            />
            <PrivateArtifactImage
              runId={runId}
              artifactId={attempt.evidence.after}
              label="修复后截图（after）"
            />
          </div>
        ) : null}

        {publication ? <RepairPublicationSection publication={publication} /> : null}
      </div>
    </div>
  );
}

export function CiRepairPanel({
  runId,
  repairs,
  results,
  refreshing = false,
  originalGateFailed = false,
  onRefresh,
  onSelectResult,
  onInspectSymbol,
}: {
  runId: number;
  repairs: AttemptInfo[];
  results: Result[];
  refreshing?: boolean;
  originalGateFailed?: boolean;
  onRefresh?: () => void;
  onSelectResult?: (resultId: number) => void;
  onInspectSymbol?: (repoId: number, sid: string) => void;
}) {
  const resultMap = useMemo(() => {
    const map = new Map<number, Result>();
    for (const r of results) map.set(r.id, r);
    return map;
  }, [results]);

  const failureTriageSummary = useMemo(() => {
    let failed = 0;
    let quarantined = 0;
    let nonOutdated = 0;
    let repairable = 0;
    for (const r of results) {
      if (r.status !== 'failed' && r.status !== 'error') continue;
      failed += 1;
      if (r.quarantined) quarantined += 1;
      else if (r.triage?.repairable) repairable += 1;
      else nonOutdated += 1;
    }
    return { failed, quarantined, nonOutdated, repairable };
  }, [results]);

  const groups = useMemo(() => {
    const byResult = new Map<number, AttemptInfo[]>();
    const sorted = [...repairs].sort((a, b) => {
      const ta = Date.parse(a.created_at) || 0;
      const tb = Date.parse(b.created_at) || 0;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
    for (const item of sorted) {
      const arr = byResult.get(item.result_id) ?? [];
      arr.push(item);
      byResult.set(item.result_id, arr);
    }

    return Array.from(byResult.entries()).map(([resultId, list]) => {
      const byId = new Map<number, AttemptInfo>();
      for (const a of list) byId.set(a.id, a);

      const childrenByParent = new Map<number, AttemptInfo[]>();
      const roots: AttemptInfo[] = [];
      const orphans: AttemptInfo[] = [];

      for (const a of list) {
        if (a.parent_id !== null && a.parent_id !== undefined) {
          if (byId.has(a.parent_id)) {
            const arr = childrenByParent.get(a.parent_id) ?? [];
            arr.push(a);
            childrenByParent.set(a.parent_id, arr);
          } else {
            orphans.push(a);
          }
        } else {
          roots.push(a);
        }
      }

      return {
        resultId,
        result: resultMap.get(resultId) ?? null,
        roots,
        childrenByParent,
        orphans,
      };
    });
  }, [repairs, resultMap]);

  return (
    <section>
      <div className="head">
        <h2>
          <StudioIcon name="code" size={18} />
          CI 自动修复证据（L1 / L2 / PO 作用域）
        </h2>
        <div className="meta">
          {originalGateFailed ? (
            <span className="pill bad">原构建失败仍保留</span>
          ) : null}
          <span className="pill">{repairs.length} 条记录</span>
          {onRefresh ? (
            <button type="button" className="btn mini" disabled={refreshing} onClick={onRefresh}>
              <StudioIcon name="refresh" size={13} />
              刷新修复记录
            </button>
          ) : null}
        </div>
      </div>

      <div className="sm sub mb">
        外部 CI 修复由项目 Runner 独立执行与验证（不会自动合并，也无平台直接回写按钮）。后续创建修复 PR 或人工合并后，原失败构建记录与门禁结论始终保留不变。用量按层独立统计，不与下方平台 AI 用量重复累计。
      </div>

      {groups.length === 0 ? (
        <div className="empty" style={{ textAlign: 'left', display: 'grid', gap: 6 }}>
          <div style={{ color: 'var(--text-primary)', fontWeight: 500 }}>
            本次构建暂无 CI 自动修复记录
          </div>
          {failureTriageSummary.failed > 0 ? (
            <div className="sm sub">
              共 {failureTriageSummary.failed} 条失败：可修复候选{' '}
              <b className="mono">{failureTriageSummary.repairable}</b> · 已隔离{' '}
              <b className="mono">{failureTriageSummary.quarantined}</b> · 非脚本过时/不可修复{' '}
              <b className="mono">{failureTriageSummary.nonOutdated}</b>。
              若存在可修复候选但无尝试记录，请检查 CI 是否具备{' '}
              <code className="font-mono">ci:repair</code> 权限、模型是否可用，以及测试根是否具备有效的清理证明。
            </div>
          ) : (
            <div className="sm muted">本次构建无失败用例或未触发修复工作流。</div>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {groups.map((group) => (
            <div
              key={group.resultId}
              style={{
                border: '1px solid var(--border-subtle)',
                borderRadius: 10,
                padding: 14,
                background: 'var(--bg-surface)',
              }}
            >
              <div className="between wrap" style={{ gap: 8, marginBottom: 10 }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <i className="dot bad" />
                  <b>{group.result ? group.result.title : `Result #${group.resultId}`}</b>
                  {group.result?.triage ? (
                    <span className="pill bad font-mono">{group.result.triage.category}</span>
                  ) : null}
                  {group.result?.quarantined ? <span className="pill warn">已隔离</span> : null}
                </div>
                {onSelectResult && group.result ? (
                  <button
                    type="button"
                    className="link sm"
                    onClick={() => onSelectResult(group.resultId)}
                  >
                    查看原始失败
                    <StudioIcon name="right" size={13} />
                  </button>
                ) : null}
              </div>

              {group.result?.error_message ? (
                <div
                  className="font-mono sm"
                  style={{
                    color: 'var(--fail-fg)',
                    background: 'var(--fail-bg)',
                    border: '1px solid var(--fail-border)',
                    borderRadius: 6,
                    padding: '6px 10px',
                    marginBottom: 12,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {group.result.error_message}
                </div>
              ) : null}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {group.roots.map((root) => (
                  <div key={root.id}>
                    <AttemptCard
                      runId={runId}
                      attempt={root}
                      onInspectSymbol={onInspectSymbol}
                    />
                    {(group.childrenByParent.get(root.id) ?? []).map((child) => (
                      <AttemptCard
                        key={child.id}
                        runId={runId}
                        attempt={child}
                        nested
                        onInspectSymbol={onInspectSymbol}
                      />
                    ))}
                  </div>
                ))}
                {group.orphans.map((orphan) => (
                  <AttemptCard
                    key={orphan.id}
                    runId={runId}
                    attempt={orphan}
                    orphanL2
                    onInspectSymbol={onInspectSymbol}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
