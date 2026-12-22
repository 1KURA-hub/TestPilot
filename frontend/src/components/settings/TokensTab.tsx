import { App as AntdApp, Form, Input, InputNumber, Modal, Popconfirm, Select } from 'antd';
import { useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import type { Request } from '../../api/useRequest';
import { StudioIcon } from '../StudioIcon';
import { formatDateTime } from '../symbolUtils';
import { ActionButton, LoadError, MetaList, StatusBadge, TechDetails } from '../ui';
import { FormActions, IssuedTokenModal } from './FormParts';
import type { RepositoryView } from './repoConfig';
import { REPOSITORY_ERRORS, send, settingsClient } from './settingsApi';
import { ListTab } from './SettingsTab';

type TokenView = ApiSchemas['TokenView'];
type TokenScope = TokenView['scopes'][number];

const SCOPE_LABEL: Record<TokenScope, string> = {
  'ci:report': '上报结果',
  'ci:repair': 'AI 修复',
  'ci:run': '触发执行',
  'ci:sync': '仓库同步',
  'ci:generate': '原生生成',
  'ci:publish': '发布与状态观测',
};

/** 这些权限必须单独使用，并绑定一个仓库 */
const REPOSITORY_SCOPES: readonly TokenScope[] = ['ci:sync', 'ci:generate', 'ci:publish'];
const needsRepository = (scopes: readonly TokenScope[]) =>
  scopes.some((scope) => REPOSITORY_SCOPES.includes(scope));

const SCOPE_OPTIONS = (
  ['ci:report', 'ci:repair', 'ci:sync', 'ci:generate', 'ci:publish'] as const
).map((value) => ({
  value,
  label: `${SCOPE_LABEL[value]} (${value}${needsRepository([value]) ? '，须专用且绑定仓库' : ''})`,
}));

interface TokenFormValues {
  name: string;
  scopes: TokenScope[];
  repository_id?: number;
  expires_in_days?: number | null;
}

/** 还没有加载成功时不能当作没有仓库 */
function describeRepoChoice({ data, error }: Request<RepositoryView[]>): string {
  if (!data) return error ? '仓库没有加载成功' : '正在加载仓库…';
  return data.length === 0 ? '请先在「仓库接入」中接入仓库' : '选择目标仓库';
}

function TokenForm({
  repos,
  saving,
  onSave,
  onCancel,
}: {
  repos: Request<RepositoryView[]>;
  saving: boolean;
  onSave: (values: TokenFormValues) => void;
  onCancel: () => void;
}) {
  const [form] = Form.useForm<TokenFormValues>();
  const scopes: TokenScope[] = Form.useWatch('scopes', form) ?? [];
  const repoHint = describeRepoChoice(repos);
  return (
    <Form
      form={form}
      layout="vertical"
      requiredMark={false}
      initialValues={{ name: '', scopes: ['ci:report'], expires_in_days: 90 }}
      onFinish={onSave}
    >
      <Form.Item
        name="name"
        label="凭证名称"
        rules={[{ required: true, whitespace: true, message: '请输入凭证名称' }]}
      >
        <Input placeholder="例如：GitHub Actions 主分支" />
      </Form.Item>
      <Form.Item
        name="scopes"
        label="授权范围"
        extra="只选择流水线需要的权限。"
        rules={[
          { required: true, type: 'array', min: 1, message: '请至少选择一项权限' },
          {
            validator: async (_, values: TokenScope[] = []) => {
              if (values.length > 1 && needsRepository(values)) {
                throw new Error('ci:sync、ci:generate 与 ci:publish 必须为专用凭证，不能与其他权限混选');
              }
            },
          },
        ]}
      >
        <Select mode="multiple" options={SCOPE_OPTIONS} placeholder="选择所需权限" />
      </Form.Item>
      {needsRepository(scopes) ? (
        <Form.Item
          name="repository_id"
          label="绑定仓库"
          rules={[{ required: true, message: '请选择绑定的仓库' }]}
          extra={
            <>
              凭证只能用于这里选择的仓库。
              <LoadError message={repos.error} onRetry={repos.reload} />
            </>
          }
        >
          <Select
            loading={repos.loading}
            placeholder={repoHint}
            notFoundContent={repoHint}
            options={repos.data?.map((repo) => ({ label: repo.full_name, value: repo.id }))}
          />
        </Form.Item>
      ) : null}
      <Form.Item name="expires_in_days" label="有效期（天，留空为长期有效）">
        <InputNumber min={1} max={365} precision={0} style={{ width: '100%' }} placeholder="90" />
      </Form.Item>
      <FormActions submitLabel="生成凭证" saving={saving} onCancel={onCancel} />
    </Form>
  );
}

export function TokensTab({
  pid,
  tokens,
  repos,
}: {
  pid: number;
  tokens: Request<TokenView[]>;
  repos: Request<RepositoryView[]>;
}) {
  const { message } = AntdApp.useApp();
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);

  const repositoryName = (id: number) => {
    if (!repos.data) return `#${id}`;
    return repos.data.find((repo) => repo.id === id)?.full_name ?? '已解绑的仓库';
  };
  const describeToken = (token: TokenView) =>
    [
      `权限：${token.scopes.map((scope) => SCOPE_LABEL[scope] ?? scope).join('、')}`,
      token.repository_id === null ? '' : `仓库：${repositoryName(token.repository_id)}`,
      token.expires_at ? `到期：${formatDateTime(token.expires_at)}` : '长期有效',
      token.last_used_at ? `最近使用：${formatDateTime(token.last_used_at)}` : '还没有使用过',
    ]
      .filter(Boolean)
      .join(' · ');

  const create = async (values: TokenFormValues) => {
    setSaving(true);
    const { ok, data, error } = await send(
      settingsClient.POST('/api/v1/projects/{pid}/tokens', {
        params: { path: { pid } },
        body: {
          name: values.name.trim(),
          scopes: values.scopes,
          repository_id: needsRepository(values.scopes) ? (values.repository_id ?? null) : null,
          expires_in_days: values.expires_in_days ?? null,
        },
      }),
      '创建失败，请稍后重试。',
      REPOSITORY_ERRORS,
    );
    setSaving(false);
    if (ok && data) {
      setCreating(false);
      setIssued(data.token);
      tokens.reload();
    } else if (error) {
      void message.error(error);
    }
  };

  const revoke = async (id: number) => {
    const { ok, error } = await send(
      settingsClient.DELETE('/api/v1/tokens/{id}', { params: { path: { id } } }),
      '吊销失败，请稍后重试。',
    );
    if (ok) {
      void message.success('CI 凭证已吊销');
      tokens.reload();
    } else if (error) {
      void message.error(error);
    }
  };

  return (
    <>
      <ListTab
        intro="流水线使用 CI 凭证向平台上报结果、同步仓库或提交修复。凭证原文只在创建时显示一次。"
        action={
          <ActionButton
            variant="primary"
            icon={<StudioIcon name="key" size={14} />}
            onClick={() => setCreating(true)}
          >
            新建凭证
          </ActionButton>
        }
        request={tokens}
        empty={{ title: '还没有 CI 凭证', reason: '创建凭证并保存到仓库的 Secrets 后，流水线才能上报测试结果。' }}
      >
        {(items) => (
          <>
            <ul className="ds-list set-list" aria-label="CI 凭证">
              {items.map((token) => (
                <li key={token.id} className="ds-list-item listrow">
                  <div className="ds-list-main">
                    <div className="ds-row">
                      <span className="ds-list-title">{token.name}</span>
                      {token.revoked_at ? <StatusBadge compact status="neutral" label="已吊销" /> : null}
                    </div>
                    <div className="ds-list-sub">{describeToken(token)}</div>
                  </div>
                  {token.revoked_at ? null : (
                    <Popconfirm
                      title="吊销这个 CI 凭证？"
                      description="吊销后立即失效，使用它的流水线将无法访问平台。"
                      okText="确认吊销"
                      cancelText="取消"
                      onConfirm={() => revoke(token.id)}
                    >
                      <ActionButton size="small" aria-label={`吊销 ${token.name}`}>
                        吊销
                      </ActionButton>
                    </Popconfirm>
                  )}
                </li>
              ))}
            </ul>
            <TechDetails>
              <MetaList
                dense
                columns={1}
                items={items.map((token) => ({
                  key: String(token.id),
                  label: token.name,
                  value: [
                    `#${token.id}`,
                    `${token.prefix}…`,
                    token.scopes.join(', '),
                    token.repository_id === null ? '' : `仓库 #${token.repository_id}`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  mono: true,
                }))}
              />
            </TechDetails>
          </>
        )}
      </ListTab>
      <Modal
        title="新建 CI 凭证"
        open={creating}
        width={460}
        footer={null}
        destroyOnHidden
        onCancel={saving ? undefined : () => setCreating(false)}
      >
        <div className="cx-app ds-portal">
          <TokenForm
            repos={repos}
            saving={saving}
            onSave={(values) => void create(values)}
            onCancel={() => setCreating(false)}
          />
        </div>
      </Modal>
      <IssuedTokenModal
        title="请立即保存你的 CI 凭证"
        token={issued}
        onClose={() => setIssued(null)}
      />
    </>
  );
}
