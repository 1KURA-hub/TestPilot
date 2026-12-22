import { Drawer, Empty, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { apiClient } from '../api/client';
import { useSession } from '../contexts/SessionContext';
import { FailedView } from './resultDetail/FailedView';
import { HealedView } from './resultDetail/HealedView';
import { PassedView } from './resultDetail/PassedView';
import { SourceActions, canOpenSymbol } from './resultDetail/SourceActions';
import {
  getExternalMeta,
  resolveResultView,
  type HealMatch,
  type RepairAttempt,
  type ResultDetail,
} from './resultDetail/resultDetailUtils';
import './resultDetail/resultDetail.css';
import { SymbolDetailDrawer } from './SymbolDetailDrawer';

const NO_HEALS: HealMatch = { heals: [], ambiguous: false };

export interface ResultDetailDrawerProps {
  runId: number | null;
  resultId: number | null;
  ciFiles?: Record<string, string>;
  /** 当前运行的 CI 修复记录（来自报告接口），用于判断是否展示「修复后通过」 */
  repairs?: RepairAttempt[];
  /** 该结果的平台自动修复记录（来自报告接口） */
  heals?: HealMatch;
  /** 跳转到报告中的修复记录；未提供时不渲染入口 */
  onViewRepairs?: () => void;
  open: boolean;
  onClose: () => void;
}

export function ResultDetailDrawer({
  runId,
  resultId,
  ciFiles,
  repairs,
  heals = NO_HEALS,
  onViewRepairs,
  open,
  onClose,
}: ResultDetailDrawerProps) {
  const { projectEpoch } = useSession();
  const [detail, setDetail] = useState<ResultDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [symbolDrawerOpen, setSymbolDrawerOpen] = useState(false);

  useEffect(() => {
    setSymbolDrawerOpen(false);
    setDetail(null);
  }, [projectEpoch]);

  useEffect(() => {
    if (!open || runId === null || resultId === null) {
      setSymbolDrawerOpen(false);
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    setSymbolDrawerOpen(false);

    void (async () => {
      try {
        const { data, response } = await apiClient.GET(
          '/api/v1/runs/{id}/results/{rid}',
          {
            params: { path: { id: runId, rid: resultId } },
            signal: controller.signal,
          },
        );
        if (!cancelled && !controller.signal.aborted && response.ok && data) {
          setDetail(data);
        }
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
      } finally {
        if (!cancelled && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, runId, resultId]);

  const gitTest = detail ? (getExternalMeta(detail)?.git_test ?? null) : null;
  const symbolTarget = canOpenSymbol(gitTest) ? gitTest : null;

  const renderDetail = () => {
    if (loading) return <Skeleton active paragraph={{ rows: 10 }} />;
    if (!detail || runId === null) return <Empty description="暂无可展示的结果详情" />;

    const view = resolveResultView(detail, repairs);
    const shared = {
      detail,
      runId,
      ciFiles,
      sourceActions: symbolTarget ? (
        <SourceActions gitTest={symbolTarget} onOpenSymbol={() => setSymbolDrawerOpen(true)} />
      ) : null,
    };
    if (view.kind === 'passed' || view.kind === 'skipped') return <PassedView {...shared} />;
    if (view.kind === 'failed') {
      return (
        <FailedView {...shared} latestRepair={view.latestRepair} onViewRepairs={onViewRepairs} />
      );
    }
    return (
      <HealedView
        {...shared}
        onViewRepairs={onViewRepairs}
        record={
          view.source === 'repair'
            ? { source: 'repair', repair: view.repair }
            : { source: 'heal', match: heals }
        }
      />
    );
  };

  return (
    <Drawer
      title="结果详情"
      width={780}
      open={open}
      onClose={onClose}
      destroyOnHidden={false}
    >
      {renderDetail()}
      <SymbolDetailDrawer
        repoId={symbolTarget?.repository_id ?? null}
        sid={symbolTarget?.sid ?? null}
        open={symbolDrawerOpen}
        onClose={() => setSymbolDrawerOpen(false)}
      />
    </Drawer>
  );
}
