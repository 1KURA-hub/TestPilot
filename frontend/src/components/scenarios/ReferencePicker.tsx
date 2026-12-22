import { Button, Checkbox, Input, Modal, Radio } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../../api/client';
import { DOC_TYPE_TERMS, translateTerm } from '../../i18n/terms';
import {
  canSendToModel,
  extractScenarioApiError,
  isAbortError,
  type Annotation,
  type ScenarioInput,
} from './scenarioUtils';

type Material = ApiSchemas['Material'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

export const MAX_REFERENCES = 10;
export const UNSENDABLE_REASON = '含代码、结构化或多行内容，不能发送给 AI';

/** 已选参考资料；`ref` 是后端识别用的编号，只在「技术信息」中展示。 */
export interface SelectedReference {
  ref: string;
  title: string;
  typeLabel: string;
  snippet: string;
}

export function noteToReference(note: Annotation): SelectedReference {
  return {
    ref: `note:${note.id}`,
    title: note.content.split('\n')[0].slice(0, 60),
    typeLabel: '团队约定',
    snippet: note.content,
  };
}

function materialToReference(item: Material): SelectedReference {
  return {
    ref: `chunk:${item.chunk_id}`,
    title: item.title,
    typeLabel: translateTerm(DOC_TYPE_TERMS, item.doc_type, '资料'),
    snippet: item.snippet,
  };
}

/** 设计来源决定默认先看哪类资料；代码变更没有对应的资料类型，默认看全部。 */
const DEFAULT_DOC_TYPE: Record<ScenarioInput['kind'], string> = {
  requirement: 'requirement',
  api: 'openapi',
  change: 'all',
};

export function ReferencePicker({
  open,
  kind,
  target,
  notes,
  forModel,
  selected,
  onChange,
  onClose,
}: {
  open: boolean;
  kind: ScenarioInput['kind'];
  target: { repoId: number; root: string; framework: string; commitSha: string } | null;
  notes: Annotation[];
  /** 所选内容会发送给 AI 模型；手工填写时只作为依据 */
  forModel: boolean;
  selected: SelectedReference[];
  onChange: (next: SelectedReference[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [docType, setDocType] = useState(DEFAULT_DOC_TYPE[kind]);
  const [result, setResult] = useState<{ query: string; items: Material[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => setDocType(DEFAULT_DOC_TYPE[kind]), [kind]);

  // 换了仓库或版本后，旧的搜索结果不再适用
  useEffect(() => {
    abortRef.current?.abort();
    setResult(null);
    setError(null);
    setLoading(false);
  }, [target?.repoId, target?.root, target?.framework, target?.commitSha]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const search = async (value: string) => {
    const q = value.trim();
    abortRef.current?.abort();
    if (!q || !target) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const { data, error: apiError, response } = await scopedClient.GET('/api/v1/repositories/{rid}/knowledge', {
        params: {
          path: { rid: target.repoId },
          query: {
            root: target.root,
            framework: target.framework as ScenarioInput['framework'],
            commit_sha: target.commitSha,
            q,
            limit: 20,
          },
        },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.ok && data) {
        setResult({ query: q, items: data.documents });
      } else {
        const message = extractScenarioApiError(apiError, '搜索资料失败，请稍后重试');
        setError(message);
      }
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError('网络异常，无法搜索资料');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const materials = result?.items ?? [];
  const visible = docType === 'all' ? materials : materials.filter((item) => item.doc_type === docType);
  const matchedNotes = useMemo(() => {
    const q = (result?.query ?? '').toLowerCase();
    return notes.filter((note) => !q || note.content.toLowerCase().includes(q));
  }, [notes, result?.query]);

  const isSelected = (ref: string) => selected.some((item) => item.ref === ref);
  const toggle = (item: SelectedReference) => {
    if (isSelected(item.ref)) onChange(selected.filter((row) => row.ref !== item.ref));
    else if (selected.length < MAX_REFERENCES) onChange([...selected, item]);
  };

  const renderRow = (item: SelectedReference) => {
    const checked = isSelected(item.ref);
    const unsendable = forModel && !canSendToModel(item.snippet);
    return (
      <li key={item.ref} className="ds-list-item">
        <Checkbox
          checked={checked}
          disabled={!checked && (unsendable || selected.length >= MAX_REFERENCES)}
          onChange={() => toggle(item)}
          className="ds-list-main"
        >
          <span className="ds-list-title">{item.title}</span>
          <span className="ds-list-sub"> · {item.typeLabel}</span>
          <span className="ds-list-sub ds-snippet">{item.snippet}</span>
          {unsendable ? <span className="ds-warn">{UNSENDABLE_REASON}</span> : null}
        </Checkbox>
      </li>
    );
  };

  return (
    <Modal
      title="添加参考资料"
      open={open}
      width={720}
      onCancel={onClose}
      footer={
        <div className="ds-between" style={{ alignItems: 'center' }}>
          <span className="ds-hint">
            已选 {selected.length} / {MAX_REFERENCES}
          </span>
          <Button type="primary" autoInsertSpace={false} onClick={onClose}>
            完成
          </Button>
        </div>
      }
    >
      <div className="ds-field" style={{ gap: 14 }}>
        <Input.Search
          autoFocus
          allowClear
          aria-label="搜索参考资料"
          placeholder="输入资料中的关键词，如：发帖、401"
          enterButton={<Button autoInsertSpace={false}>搜索</Button>}
          value={query}
          loading={loading}
          onChange={(event) => setQuery(event.target.value)}
          // 点击清除时 AntD 也会触发 onSearch，此时回到未搜索状态
          onSearch={(value, _event, info) => void search(info?.source === 'clear' ? '' : value)}
        />
        <Radio.Group
          size="small"
          optionType="button"
          aria-label="资料类型"
          value={docType}
          onChange={(event) => setDocType(event.target.value as string)}
          options={[
            { value: 'all', label: '全部' },
            ...Object.keys(DOC_TYPE_TERMS).map((type) => ({
              value: type,
              label: translateTerm(DOC_TYPE_TERMS, type),
            })),
          ]}
        />

        {error ? <p className="ds-error">{error}</p> : null}

        <section className="ds-field" aria-label="业务资料">
          <h3 className="ds-label">业务资料</h3>
          {!result ? (
            <p className="ds-hint">输入关键词后，从知识库中查找相关片段。</p>
          ) : visible.length > 0 ? (
            <>
              <ul className="ds-list" style={{ maxHeight: 260, overflowY: 'auto' }}>
                {visible.map((item) => renderRow(materialToReference(item)))}
              </ul>
              {forModel && visible.every((item) => !canSendToModel(item.snippet)) ? (
                <p className="ds-hint">
                  这些资料都不能发送给 AI。可以把要点写进需求描述，或在「高级设置」中改为手工填写，再把它们作为依据。
                </p>
              ) : null}
            </>
          ) : materials.length > 0 ? (
            <p className="ds-hint">
              「{translateTerm(DOC_TYPE_TERMS, docType)}」中没有结果，其他类型有 {materials.length} 条。{' '}
              <button type="button" className="ds-text-button" onClick={() => setDocType('all')}>
                查看全部
              </button>
            </p>
          ) : (
            <p className="ds-hint">没有找到包含「{result.query}」的资料，可以换个关键词。</p>
          )}
        </section>

        {matchedNotes.length > 0 ? (
          <section className="ds-field" aria-label="团队约定">
            <h3 className="ds-label">团队约定</h3>
            <ul className="ds-list" style={{ maxHeight: 220, overflowY: 'auto' }}>
              {matchedNotes.map((note) => renderRow(noteToReference(note)))}
            </ul>
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
