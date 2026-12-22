import { Alert, App as AntdApp, Form, Input, Modal, Popconfirm, Switch } from 'antd';
import { useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import { unwrap } from '../../api/requestErrors';
import { useRequest } from '../../api/useRequest';
import { StudioIcon } from '../StudioIcon';
import {
  ActionButton,
  EmptyState,
  LoadError,
  MetaList,
  StatusBadge,
  TechDetails,
  type StatusView,
} from '../ui';
import { FormActions } from './FormParts';
import { send, settingsClient, WEBHOOK_ERRORS } from './settingsApi';
import { TabIntro } from './SettingsTab';

type HookInput = ApiSchemas['Hook'];

const DELIVERY_STATUS: Record<string, StatusView> = {
  sent: { kind: 'passed', label: '已送达' },
  pending: { kind: 'running', label: '等待发送' },
  failed: { kind: 'failed', label: '发送失败' },
  disabled: { kind: 'neutral', label: '未发送（通知已停用）' },
};

/** 事件编号的格式是「类型:编号」 */
const EVENT_LABEL: Record<string, string> = {
  failed: '构建出现失败用例',
  group: '测试任务结束',
  repair: '已创建修复 PR',
};

/** 接口没有约束投递记录的字段，这里只取页面用到的内容 */
function readDelivery(raw: Record<string, unknown>) {
  const event = String(raw.event ?? '');
  const status = String(raw.status ?? '');
  return {
    event,
    title: EVENT_LABEL[event.split(':')[0]] ?? '其他通知',
    status,
    view: DELIVERY_STATUS[status] ?? { kind: 'neutral' as const, label: '未知状态' },
    attempts: Number(raw.attempts ?? 0),
    error: raw.error ? String(raw.error) : '',
  };
}

function WebhookForm({
  enabled,
  saving,
  error,
  onSave,
  onCancel,
}: {
  enabled: boolean;
  saving: boolean;
  error: string | null;
  onSave: (values: HookInput) => void;
  onCancel: () => void;
}) {
  return (
    <Form<HookInput>
      layout="vertical"
      requiredMark={false}
      initialValues={{ url: '', secret: '', enabled }}
      onFinish={onSave}
    >
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 14 }} /> : null}
      <Form.Item
        name="url"
        label="Webhook 地址"
        extra="只支持公网 HTTPS 地址。已保存的地址和密钥不会显示，更新时需要重新填写。"
        rules={[
          { required: true, whitespace: true, message: '请输入 Webhook 地址' },
          { pattern: /^https:\/\/.+/i, message: '必须以 https:// 开头' },
        ]}
      >
        <Input placeholder="https://hooks.example.com/aitp" autoComplete="off" />
      </Form.Item>
      <Form.Item
        name="secret"
        label="签名密钥（16–256 位）"
        rules={[
          { required: true, message: '请输入签名密钥' },
          { min: 16, message: '签名密钥至少需要 16 个字符' },
          { max: 256, message: '签名密钥最多 256 个字符' },
        ]}
      >
        <Input.Password placeholder="输入至少 16 位的签名密钥" autoComplete="new-password" />
      </Form.Item>
      <Form.Item name="enabled" label="启用通知推送" valuePropName="checked">
        <Switch />
      </Form.Item>
      <FormActions submitLabel="保存配置" saving={saving} onCancel={onCancel} />
    </Form>
  );
}

export function WebhookTab({ pid }: { pid: number }) {
  const { message } = AntdApp.useApp();
  const hook = useRequest(`webhook-${pid}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/projects/{pid}/webhook', { params: { path: { pid } }, signal }),
      '通知配置加载失败，请稍后重试。',
    ),
  );
  const info = hook.data;
  const deliveries = (info?.deliveries ?? []).map(readDelivery);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const openForm = () => {
    setSaveError(null);
    setEditing(true);
  };

  const save = async (values: HookInput) => {
    setSaving(true);
    setSaveError(null);
    const { ok, error } = await send(
      settingsClient.PUT('/api/v1/projects/{pid}/webhook', {
        params: { path: { pid } },
        body: { ...values, url: values.url.trim() },
      }),
      '保存失败，请确认地址可以从公网通过 HTTPS 访问。',
      WEBHOOK_ERRORS,
    );
    setSaving(false);
    if (ok) {
      setEditing(false);
      void message.success('通知配置已保存');
      hook.reload();
    } else {
      setSaveError(error);
    }
  };

  const remove = async () => {
    const { ok, error } = await send(
      settingsClient.DELETE('/api/v1/projects/{pid}/webhook', { params: { path: { pid } } }),
      '删除失败，请稍后重试。',
    );
    if (ok) {
      void message.success('通知配置已删除');
      hook.reload();
    } else if (error) {
      void message.error(error);
    }
  };

  const editButton = (
    <ActionButton variant="primary" onClick={openForm}>
      {info?.configured ? '更新 Webhook' : '配置 Webhook'}
    </ActionButton>
  );

  return (
    <div className="ds-page">
      <TabIntro
        actions={
          info?.configured ? (
            <>
              <ActionButton
                icon={<StudioIcon name="refresh" size={14} />}
                loading={hook.loading}
                onClick={hook.reload}
              >
                刷新
              </ActionButton>
              <Popconfirm
                title="删除通知配置？"
                description="删除后不再发送通知，下面的通知记录也会一起删除。"
                okText="确认删除"
                cancelText="取消"
                onConfirm={remove}
              >
                <ActionButton>删除</ActionButton>
              </Popconfirm>
              {editButton}
            </>
          ) : null
        }
      >
        测试任务结束、构建出现失败或创建修复 PR 时，向你的系统发送通知。通知投递失败不影响原始测试执行与门禁结果。
      </TabIntro>
      <LoadError message={hook.error} onRetry={hook.reload} />
      {!info ? (
        hook.error ? null : (
          <p className="ds-hint" role="status">
            正在加载…
          </p>
        )
      ) : !info.configured ? (
        <EmptyState
          title="还没有配置通知"
          reason="填写接收通知的 Webhook 地址后，测试结果会自动推送过去。"
          action={editButton}
        />
      ) : (
        <>
          <div className="ds-row">
            <span className="ds-label">Webhook 状态</span>
            <StatusBadge
              status={info.enabled ? 'passed' : 'neutral'}
              label={info.enabled ? '已启用' : '已停用'}
            />
          </div>
          <section className="ds-field">
            <h2 className="ds-heading">最近的通知</h2>
            {deliveries.length === 0 ? (
              <p className="ds-hint">还没有发送过通知。</p>
            ) : (
              <>
                <ul className="ds-list" aria-label="最近的通知">
                  {deliveries.map((item, index) => (
                    <li key={index} className="ds-list-item">
                      <div className="ds-list-main">
                        <div className="ds-list-title">{item.title}</div>
                        <div className="ds-list-sub">
                          {item.attempts > 0 ? `已尝试 ${item.attempts} 次` : '还没有尝试发送'}
                        </div>
                      </div>
                      <StatusBadge status={item.view.kind} label={item.view.label} />
                    </li>
                  ))}
                </ul>
                <TechDetails>
                  <MetaList
                    dense
                    columns={1}
                    items={deliveries.map((item, index) => ({
                      key: String(index),
                      label: `${index + 1}. ${item.title}`,
                      value: [item.event, item.status, item.error].filter(Boolean).join(' · '),
                      mono: true,
                    }))}
                  />
                </TechDetails>
              </>
            )}
          </section>
        </>
      )}
      <Modal
        title={info?.configured ? '更新 Webhook 通知' : '配置 Webhook 通知'}
        open={editing}
        width={480}
        footer={null}
        destroyOnHidden
        onCancel={saving ? undefined : () => setEditing(false)}
      >
        <div className="cx-app ds-portal">
          <WebhookForm
            enabled={info?.configured ? info.enabled : true}
            saving={saving}
            error={saveError}
            onSave={(values) => void save(values)}
            onCancel={() => setEditing(false)}
          />
        </div>
      </Modal>
    </div>
  );
}
