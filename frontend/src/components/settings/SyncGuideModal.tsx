import { App as AntdApp, Form, Input, InputNumber, Modal } from 'antd';
import { useState } from 'react';
import '../knowledge/knowledge.css';
import { StudioIcon } from '../StudioIcon';
import { ActionButton } from '../ui';
import { FormActions, IssuedTokenModal, useCopy } from './FormParts';
import { buildWorkflowSnippet, type RepositoryView } from './repoConfig';
import { REPOSITORY_ERRORS, send, settingsClient } from './settingsApi';

interface SyncTokenValues {
  name: string;
  expires_in_days?: number | null;
}

/** 说明如何在仓库 CI 中加入识别步骤，并可以直接签发需要的凭证 */
export function SyncGuideModal({
  pid,
  repo,
  onClose,
  onTokensChanged,
}: {
  pid: number;
  repo: RepositoryView | null;
  onClose: () => void;
  onTokensChanged: () => void;
}) {
  const { message } = AntdApp.useApp();
  const copy = useCopy();
  const [issuing, setIssuing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);

  const issue = async (values: SyncTokenValues) => {
    if (!repo) return;
    setSaving(true);
    const { ok, data, error } = await send(
      settingsClient.POST('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid } },
        body: {
          name: values.name.trim(),
          scopes: ['ci:sync'],
          repository_id: repo.id,
          expires_in_days: values.expires_in_days ?? null,
        },
      }),
      '签发失败，请稍后重试。',
      REPOSITORY_ERRORS,
    );
    setSaving(false);
    if (ok && data) {
      setIssuing(false);
      setIssued(data.token);
      onTokensChanged();
    } else if (error) {
      void message.error(error);
    }
  };

  const close = () => {
    setIssuing(false);
    onClose();
  };

  const snippet = repo ? buildWorkflowSnippet(repo) : '';
  return (
    <>
      <Modal
        title={repo ? `CI 接入与重新同步指引 · ${repo.full_name}` : 'CI 接入与重新同步指引'}
        open={repo !== null}
        width={680}
        footer={null}
        destroyOnHidden
        onCancel={close}
      >
        {repo ? (
          <div className="cx-app ds-portal">
            <ol className="set-steps">
              <li>
                签发这个仓库专用的凭证，保存到仓库的 Secrets，名称为 <code>AITP_SYNC_TOKEN</code>
                。不要把凭证写进代码。
                <div style={{ marginTop: 8 }}>
                  <ActionButton
                    size="small"
                    icon={<StudioIcon name="key" size={12} />}
                    onClick={() => setIssuing(true)}
                  >
                    签发同步凭证
                  </ActionButton>
                </div>
              </li>
              <li>
                在仓库的 Variables 中添加 <code>AITP_URL</code>、<code>AITP_KIT_REPO</code> 和{' '}
                <code>AITP_KIT_SHA</code>。
              </li>
              <li>
                把下面的步骤加入 <code>{repo.workflow}</code>，然后在 <code>{repo.default_branch}</code>{' '}
                分支上运行。
              </li>
            </ol>
            <pre className="kb-code" aria-label="识别步骤" tabIndex={0}>
              {snippet}
            </pre>
            <div className="ds-between">
              <p className="ds-hint set-intro">
                去掉 <code>--upload</code> 可以先在本地查看识别结果，不需要凭证。
              </p>
              <ActionButton
                variant="primary"
                icon={<StudioIcon name="copy" size={14} />}
                onClick={() => void copy(snippet, 'CI 步骤已复制')}
              >
                复制 YAML
              </ActionButton>
            </div>
          </div>
        ) : null}
      </Modal>
      <Modal
        title={`签发同步凭证（ci:sync）· ${repo?.full_name ?? ''}`}
        open={repo !== null && issuing}
        width={460}
        footer={null}
        destroyOnHidden
        onCancel={saving ? undefined : () => setIssuing(false)}
      >
        <div className="cx-app ds-portal">
          <p className="ds-hint">
            这个凭证只能同步当前仓库，不能上报结果或执行修复。解绑仓库时会自动吊销。
          </p>
          <Form<SyncTokenValues>
            layout="vertical"
            requiredMark={false}
            initialValues={{
              name: `sync-${repo?.full_name.split('/').pop() ?? ''}`,
              expires_in_days: 90,
            }}
            onFinish={(values) => void issue(values)}
          >
            <Form.Item
              name="name"
              label="凭证名称"
              rules={[{ required: true, whitespace: true, message: '请输入凭证名称' }]}
            >
              <Input placeholder="例如：sync-devflow" />
            </Form.Item>
            <Form.Item name="expires_in_days" label="有效期（天，留空为长期有效）">
              <InputNumber min={1} max={365} precision={0} style={{ width: '100%' }} placeholder="90" />
            </Form.Item>
            <FormActions
              submitLabel="生成同步凭证"
              saving={saving}
              onCancel={() => setIssuing(false)}
            />
          </Form>
        </div>
      </Modal>
      <IssuedTokenModal
        title="请立即保存你的仓库同步凭证"
        token={issued}
        onClose={() => setIssued(null)}
      />
    </>
  );
}
