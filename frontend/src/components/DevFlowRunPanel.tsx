import { useEffect, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../api/client';
import { StudioIcon } from './StudioIcon';

type Run = ApiSchemas['DevFlowRun'];
const client = createApiClient({ silentStatuses: [429, 503] });
const labels = {
  idle: '准备就绪', queued: '等待 AWS 启动', running: 'GitHub Actions 运行中',
  passed: '全部通过', failed: '检查未通过', dispatch_error: '启动失败', timeout: '等待结果超时',
};
const results = { passed: '通过', failed: '失败', skipped: '跳过' };

export function DevFlowRunPanel() {
  const [run, setRun] = useState<Run>();
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const busy = run?.status === 'queued' || run?.status === 'running';
  useEffect(() => {
    if (sending) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const { data } = await client.GET('/api/v1/devflow', { signal: controller.signal });
        if (!controller.signal.aborted && data) setRun(data);
      } catch {
        // Keep the last known result during a temporary loss of connectivity.
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, busy ? 5000 : 45000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [busy, sending]);

  const start = async () => {
    setSending(true);
    setMessage('');
    try {
      const { data, response } = await client.POST('/api/v1/devflow', {
        headers: { 'X-AITP-Action': 'devflow' },
      });
      if (data) setRun(data);
      else setMessage(response.status === 429
        ? `上次运行刚结束，请在 ${response.headers.get('Retry-After')} 秒后重试`
        : '云端暂时无法启动，请稍后重试');
    } catch {
      setMessage('无法连接云端，请检查网络');
    } finally { setSending(false); }
  };
  const rows = run?.report?.rows ?? [];
  return (
    <section className="devflow-run" aria-label="DevFlow Test 云端回归">
      <div className="between wrap" style={{ gap: 14 }}>
        <div>
          <h2>DevFlow Test · 云端自动化</h2>
          <p className="sub">在 GitHub Actions 运行真实的 pytest 接口测试和 Playwright 浏览器测试。所有访客共享本次结果。</p>
        </div>
        <button type="button" className="btn strong" onClick={() => void start()} disabled={busy || sending}>
          <StudioIcon name="play" size={15} />
          {sending ? '正在提交' : busy ? '云端运行中' : '运行 DevFlow Test'}
        </button>
      </div>
      <div role="status" className="row wrap" style={{ gap: 12, marginTop: 12 }}>
        {run && <b>{labels[run.status]}</b>}
        {run?.created ? <span className="sub">{new Date(run.created * 1000).toLocaleString('zh-CN')}</span> : null}
        {busy && <span>通常需要几分钟，页面会自动刷新。关闭页面后仍会继续运行。</span>}
        {run?.sha && <a className="link" href={`https://github.com/1KURA-hub/devflow-test/commit/${run.sha}`} target="_blank" rel="noreferrer">{run.sha.slice(0, 8)}</a>}
        {run?.github_run && <a className="link" href={`https://github.com/1KURA-hub/devflow-test/actions/runs/${run.github_run}`} target="_blank" rel="noreferrer">查看 GitHub 日志 ↗</a>}
        {message && <span>{message}</span>}
      </div>
      {run?.report && <details key={run.id} style={{ marginTop: 10 }}>
        <summary>查看 {rows.length} 条明细 · 通过 {rows.filter(r => r.status === 'passed').length} · 失败 {rows.filter(r => r.status === 'failed').length} · 跳过 {rows.filter(r => r.status === 'skipped').length}</summary>
        {Object.entries(run.report.checks).filter(([, v]) => v !== 'success').map(([k,v]) => <p key={k}>{k} · {v}，请查看 GitHub 日志</p>)}
        <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
          {rows.map((row,i) => <div key={i} className="devflow-result">
            <b>{row.kind.toUpperCase()}</b><span>{row.name}</span><span>{results[row.status]}</span><span>{(row.duration_ms / 1000).toFixed(2)}s</span>
          </div>)}
        </div>
      </details>}
    </section>
  );
}
