import { App as AntdApp, Checkbox, Input } from 'antd';
import type { TextAreaRef } from 'antd/es/input/TextArea';
import { useEffect, useId, useRef, useState } from 'react';
import { createApiClient, type ApiSchemas } from '../../api/client';
import { RequestError, unwrap, type ErrorMessages } from '../../api/requestErrors';
import { useSession } from '../../contexts/SessionContext';
import { LoginPrompt } from '../LoginPrompt';
import { formatDateTime } from '../symbolUtils';
import { ActionButton } from '../ui';

type Annotation = ApiSchemas['Annotation'];

const scopedClient = createApiClient({ silentStatuses: [401, 403, 404, 409, 422] });

const NOTE_ERRORS: ErrorMessages = [
  [
    /Remove sensitive material/i,
    '内容中可能有密码、Token、邮箱或很长的编号，请删除后再提交。',
  ],
  [/Unknown symbol|Unknown resource/i, '这个资源已不存在，请刷新后重试。'],
];

/** 团队约定：人工补充的使用说明，不会改动仓库代码。切换资源时由上层重新挂载，onCreated 可能在卸载后调用。 */
export function SymbolNotes({
  repoId,
  sid,
  open,
  notes,
  onCreated,
}: {
  repoId: number;
  sid: string;
  /** 抽屉是否打开；关闭后内容仍然保留，但用户看不到 */
  open: boolean;
  notes: Annotation[];
  onCreated: (note: Annotation) => void;
}) {
  const { message } = AntdApp.useApp();
  const { session, isReadOnly } = useSession();
  const [content, setContent] = useState('');
  const [allowEmbedding, setAllowEmbedding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  const boxRef = useRef<TextAreaRef>(null);
  const submitRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const submit = async () => {
    const text = content.trim();
    if (!text || saving) return;
    setSaving(true);
    setError(null);
    try {
      const note = await unwrap(
        scopedClient.POST('/api/v1/repositories/{rid}/knowledge/notes', {
          params: { path: { rid: repoId } },
          body: { sid, content: text, allow_embedding: allowEmbedding },
        }),
        '约定没有保存，请稍后重试。',
        NOTE_ERRORS,
      );
      void message.success('已补充团队约定');
      // 保存期间可能已经切换到其他资源，约定仍要交给上层记录
      onCreated(note);
      if (!mountedRef.current) return;
      // 清空后提交按钮会停用，把焦点移回输入框
      if (document.activeElement === submitRef.current) boxRef.current?.focus();
      setContent('');
      setAllowEmbedding(false);
    } catch (err) {
      const text = err instanceof RequestError ? err.message : '网络异常，约定没有保存，请稍后重试。';
      if (mountedRef.current) setError(text);
      // 已经离开这个资源或关闭了抽屉，看不到表单中的说明，用全局提示告知结果
      if (!mountedRef.current || !openRef.current) void message.error(text);
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  return (
    <section className="kb-section" aria-label="团队约定">
      <h3>团队约定{notes.length > 0 ? `（${notes.length}）` : ''}</h3>
      {notes.length === 0 ? (
        <p className="ds-hint">还没有团队约定。</p>
      ) : (
        <ul className="ds-list">
          {notes.map((note) => (
            <li key={note.id} className="ds-list-item">
              <div className="ds-list-main">
                <div className="ds-list-title" style={{ whiteSpace: 'pre-wrap' }}>
                  {note.content}
                </div>
                <div className="ds-list-sub">人工确认 · {formatDateTime(note.created_at)}</div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!session ? null : isReadOnly ? (
        <LoginPrompt>当前为只读模式，登录后可以补充团队约定。</LoginPrompt>
      ) : (
        <div className="ds-field">
          <Input.TextArea
            ref={boxRef}
            aria-label="补充团队约定"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            rows={3}
            maxLength={500}
            placeholder="例如：只能在测试环境使用，跑完需要确认订单已删除"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
          {error ? (
            <p id={errorId} className="ds-error" role="alert">
              {error}
            </p>
          ) : null}
          <p className="ds-hint">
            请不要填写密码、Token 或邮箱。约定只保存在当前版本，仓库同步新版本后需要重新补充。
          </p>
          <div className="ds-between" style={{ alignItems: 'center' }}>
            <Checkbox checked={allowEmbedding} onChange={(event) => setAllowEmbedding(event.target.checked)}>
              允许用相近的字词搜索到这条约定
            </Checkbox>
            <ActionButton
              ref={submitRef}
              variant="primary"
              loading={saving}
              disabled={!content.trim()}
              onClick={() => void submit()}
            >
              补充约定
            </ActionButton>
          </div>
        </div>
      )}
    </section>
  );
}
