import { Alert, Button, Drawer } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient } from '../../api/client';
import { useSession } from '../../contexts/SessionContext';
import { StudioIcon } from '../StudioIcon';
import {
  EMPTY_MANUAL_DESIGN,
  finalizeManualDesign,
  ManualDesignFields,
} from './ManualDesignFields';
import {
  describeSource,
  extractScenarioApiError,
  isAbortError,
  type ScenarioDesign,
  type ScenarioDetail,
} from './scenarioUtils';

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export interface ScenarioEditorDrawerProps {
  open: boolean;
  scenario: ScenarioDetail | null;
  onClose: () => void;
  onUpdated: (detail: ScenarioDetail) => void;
  onVersionConflictReload: () => void;
}

export function ScenarioEditorDrawer({
  open,
  scenario,
  onClose,
  onUpdated,
  onVersionConflictReload,
}: ScenarioEditorDrawerProps) {
  const { projectEpoch } = useSession();
  const [draft, setDraft] = useState<ScenarioDesign>(EMPTY_MANUAL_DESIGN);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (open) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectEpoch]);

  useEffect(() => {
    if (!open || !scenario) return;
    setDraft(
      scenario.current.evidence.design ?? {
        ...EMPTY_MANUAL_DESIGN,
        goal: scenario.request.requirement.slice(0, 120),
      },
    );
    setError(null);
    setConflict(false);
    // 只在打开抽屉或版本变化时重置；同一版本重新加载时保留正在填写的内容
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scenario?.id, scenario?.current.version]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const sources = useMemo(() => {
    const { references = [], symbols = [] } = scenario?.current.evidence ?? {};
    // 已有用例上的约定不能作为依据，只列出可复用封装上的约定
    return references
      .filter((item) => !item.sid || symbols.some((symbol) => symbol.sid === item.sid))
      .map((item) => ({
        value: item.ref,
        label: `${describeSource(item.ref, references)}：${item.text.slice(0, 36)}`,
      }));
  }, [scenario]);

  const handleSave = async () => {
    if (!scenario || saving) return;
    setConflict(false);
    const { design, error: problem } = finalizeManualDesign(draft);
    setError(problem);
    if (!design) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setSaving(true);
    try {
      const { data, error: apiError, response } = await scopedClient.POST(
        '/api/v1/scenarios/{id}/review',
        {
          params: { path: { id: scenario.id } },
          body: { version: scenario.current.version, action: 'edit', design },
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        onUpdated(data);
        onClose();
        return;
      }
      const isConflict = response.status === 409;
      setConflict(isConflict);
      setError(
        extractScenarioApiError(
          apiError,
          isConflict ? '请刷新后重新编辑。' : '保存失败，请检查填写内容后重试。',
        ),
      );
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError('网络异常，无法保存。');
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  return (
    <Drawer
      title={scenario ? `编辑场景设计 · 场景 #${scenario.id}` : '编辑场景设计'}
      width={680}
      open={open}
      onClose={onClose}
      destroyOnHidden
      extra={
        <div style={{ display: 'flex', gap: 8 }}>
          <Button autoInsertSpace={false} onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!scenario || scenario.stale}
            icon={<StudioIcon name="check" size={14} />}
            onClick={() => void handleSave()}
          >
            保存并重新检查
          </Button>
        </div>
      }
    >
      {scenario ? (
        <div className="cx-app ds-portal">
          {scenario.current.status === 'confirmed' ? (
            <Alert
              type="warning"
              showIcon
              message={`保存后会产生第 ${scenario.current.version + 1} 版，需要重新审核`}
              description="之前的确认会保留在审核记录中，不会用于新版本。"
            />
          ) : null}

          {scenario.stale ? (
            <Alert
              type="warning"
              showIcon
              message="知识版本已更新"
              description="请关闭后用最新版本重新设计。"
            />
          ) : null}

          {error ? (
            <Alert
              type="error"
              showIcon
              message={conflict ? '场景或知识版本已变化' : '保存失败'}
              description={error}
              action={
                conflict ? (
                  <Button
                    size="small"
                    onClick={() => {
                      onVersionConflictReload();
                      onClose();
                    }}
                  >
                    刷新最新版本
                  </Button>
                ) : undefined
              }
            />
          ) : null}

          <ManualDesignFields
            value={draft}
            onChange={setDraft}
            sources={sources}
            symbols={scenario.current.evidence.symbols}
          />
        </div>
      ) : null}
    </Drawer>
  );
}
