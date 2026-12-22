import { Alert } from 'antd';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import '../scenarios/design.css';
import { SymbolDetailDrawer } from '../SymbolDetailDrawer';
import { ActionButton, EmptyState } from '../ui';
import './regression.css';
import { RegressionConclusion } from './RegressionConclusion';
import { RegressionTaskHistory } from './RegressionTaskHistory';
import { RegressionTechDetails } from './RegressionTechDetails';
import { RegressionTestList } from './RegressionTestList';
import { RegressionVersions } from './RegressionVersions';
import { useRegression } from './useRegression';

export function GitRegressionPanel({ initialRepoId = null }: { initialRepoId?: number | null }) {
  const navigate = useNavigate();
  const regression = useRegression(initialRepoId);
  const baselineRef = useRef<HTMLSelectElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  // 关闭时保留编号，避免抽屉收起动画期间内容消失
  const [inspected, setInspected] = useState<{ sid: string; open: boolean } | null>(null);

  const { pid, repos, reposError, repo, syncs, syncsError, analysis, analysisError, conclusion, tasks } =
    regression;

  if (pid === null) return <div className="empty">请先创建或选择一个项目</div>;
  if (reposError) {
    return (
      <Alert
        type="error"
        showIcon
        message={reposError.status === 403 ? '无权限访问仓库' : '加载仓库列表失败'}
        description={reposError.message}
        action={<ActionButton onClick={() => void regression.reloadRepos()}>重试</ActionButton>}
      />
    );
  }
  if (repos === null) return <div className="empty">正在加载仓库…</div>;
  if (repos.length === 0) {
    return (
      <EmptyState
        title="当前项目尚未接入任何 GitHub 仓库"
        reason="接入仓库并完成一次同步后，就可以按代码变更推荐用例。"
        readOnly={regression.isReadOnly}
        action={
          <ActionButton variant="primary" onClick={() => navigate('/settings')}>
            前往项目设置 → 仓库接入
          </ActionButton>
        }
      />
    );
  }

  // 任务开始执行后，状态以历史列表为准
  const created = tasks?.find((item) => item.id === regression.createdTaskId);
  const showCreated = regression.createdTaskId !== null && (!created || created.status === 'waiting');

  const renderAnalysis = () => {
    if (syncsError && !regression.target) {
      return (
        <Alert
          type="error"
          showIcon
          message="加载版本列表失败"
          description={syncsError.message}
          action={<ActionButton onClick={regression.showLatest}>重试</ActionButton>}
        />
      );
    }
    if (analysisError) {
      return (
        <Alert
          type="error"
          showIcon
          message={analysisError.status === 403 ? '无权限查询代码变更' : '分析代码变更失败'}
          description={analysisError.message}
          action={<ActionButton onClick={regression.reanalyze}>重试</ActionButton>}
        />
      );
    }
    if (regression.outdated && !regression.analyzing) {
      return (
        <div className="empty" data-testid="git-impact-stale">
          {regression.baselineValid
            ? '对比版本已更改，请点击「重新分析」更新结论。'
            : '请先填写完整的基线提交号，再点击「重新分析」。'}
        </div>
      );
    }
    if (!analysis || !conclusion || regression.outdated) {
      const waiting = regression.analyzing || syncs === null || tasks === null;
      if (waiting) return <div className="empty">正在分析代码变更…</div>;
      if (!regression.root) {
        return (
          <EmptyState title="仓库中没有识别到测试目录" reason="请在项目设置中检查仓库的测试目录配置。" />
        );
      }
      // 有同步记录但都不可用时，说明最近一次同步的真实状态
      const last = syncs?.[0];
      return (
        <EmptyState
          title={last ? '这个测试目录还没有可用的版本' : '这个测试目录还没有同步过代码'}
          reason={
            !last
              ? '请先在仓库 CI 中运行同步工作流，完成后就可以分析代码变更。'
              : last.status === 'pending'
                ? '最近一次同步还在进行中，完成后请刷新页面。'
                : '最近一次同步没有成功，请在仓库 CI 中查看同步工作流的日志，处理后重新运行。'
          }
        />
      );
    }
    const { impact } = analysis;
    const viewKey = `${impact.root}-${impact.commit_sha}-${impact.baseline ?? ''}-${analysis.taskId ?? 'live'}`;
    return (
      <>
        <RegressionConclusion
          regression={regression}
          impact={impact}
          conclusion={conclusion}
          onChooseBaseline={() => baselineRef.current?.focus()}
        />
        <RegressionTestList
          key={viewKey}
          regression={regression}
          impact={impact}
          conclusion={conclusion}
          onInspect={(sid) => setInspected({ sid, open: true })}
        />
      </>
    );
  };

  return (
    <div className="ds-page rg-page" ref={topRef} tabIndex={-1}>
      <RegressionVersions regression={regression} baselineRef={baselineRef} />

      {regression.submitError ? (
        <Alert type="error" showIcon message="提交回归任务失败" description={regression.submitError.message} />
      ) : null}
      {showCreated ? (
        <Alert
          type="success"
          showIcon
          message={`已提交回归任务 #${regression.createdTaskId}，等待仓库 CI 执行`}
          description="请在 GitHub 上运行回归工作流，执行进度会显示在下方的历史回归任务中。"
        />
      ) : null}

      {renderAnalysis()}
      <RegressionTaskHistory
        key={repo?.id}
        regression={regression}
        onViewTask={(task) => {
          regression.viewTask(task);
          // 结论在页面上方，历史列表可能离得很远
          topRef.current?.focus({ preventScroll: true });
          topRef.current?.scrollIntoView({ block: 'start' });
        }}
      />
      {analysis && !regression.outdated ? (
        <RegressionTechDetails impact={analysis.impact} repo={repo} />
      ) : null}

      <SymbolDetailDrawer
        repoId={repo?.id ?? null}
        sid={inspected?.sid ?? null}
        open={inspected?.open ?? false}
        onClose={() => setInspected((prev) => prev && { ...prev, open: false })}
      />
    </div>
  );
}
