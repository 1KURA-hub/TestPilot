import { Alert, App as AntdApp, Checkbox, Form, Input, Modal, Popconfirm, Switch } from 'antd';
import { useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import type { Request } from '../../api/useRequest';
import { StudioIcon } from '../StudioIcon';
import { ActionButton, FocusSlot } from '../ui';
import { FormActions } from './FormParts';
import { ENVIRONMENT_ERRORS, send, settingsClient } from './settingsApi';
import { ListTab } from './SettingsTab';

type EnvView = ApiSchemas['EnvView'];
type Variable = ApiSchemas['Variable'];

/** 接口用它代替已保存的密钥；原样提交表示不修改 */
const SECRET_MASK = '******';
const trimUrl = (value: string) => value.trim().replace(/\/$/, '');

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** 接口会把目标地址的域名一起返回。表单中不列出，否则修改目标地址后，旧域名会留在里面一起提交。 */
function otherHosts(env: EnvView): string[] {
  const target = hostOf(env.base_url);
  return (env.allowed_hosts ?? []).filter((host) => hostOf(`http://${host}`) !== target);
}

interface EnvFormValues {
  name: string;
  base_url: string;
  allowed_hosts: string;
  is_default: boolean;
}

function EnvironmentForm({
  env,
  isFirst,
  saving,
  error,
  onSave,
  onCancel,
}: {
  env: EnvView | null;
  isFirst: boolean;
  saving: boolean;
  error: string | null;
  onSave: (body: ApiSchemas['EnvInput']) => void;
  onCancel: () => void;
}) {
  const [form] = Form.useForm<EnvFormValues>();
  const baseUrl = Form.useWatch('base_url', form) ?? env?.base_url ?? '';
  const [variables, setVariables] = useState<Variable[]>(() =>
    (env?.variables ?? []).map((item) => ({ ...item })),
  );
  const patch = (index: number, change: Partial<Variable>) =>
    setVariables((prev) => prev.map((item, i) => (i === index ? { ...item, ...change } : item)));

  const needsSecrets =
    env !== null &&
    trimUrl(baseUrl) !== trimUrl(env.base_url) &&
    variables.some((item) => item.secret && item.value === SECRET_MASK);

  const submit = (values: EnvFormValues) => {
    if (needsSecrets) return;
    onSave({
      name: values.name.trim(),
      base_url: trimUrl(values.base_url),
      allowed_hosts: values.allowed_hosts.split(/[,，\s]+/).filter(Boolean),
      is_default: values.is_default,
      variables: variables
        .map((item) => ({ ...item, key: item.key.trim() }))
        .filter((item) => item.key.length > 0),
    });
  };

  return (
    <Form
      form={form}
      layout="vertical"
      requiredMark={false}
      initialValues={{
        name: env?.name ?? '',
        base_url: env?.base_url ?? '',
        allowed_hosts: env ? otherHosts(env).join(', ') : '',
        is_default: env?.is_default ?? isFirst,
      }}
      onFinish={submit}
    >
      <Form.Item
        name="name"
        label="环境名称"
        rules={[{ required: true, whitespace: true, message: '请输入环境名称' }]}
      >
        <Input placeholder="例如：预发布环境 (Staging)" />
      </Form.Item>
      <Form.Item
        name="base_url"
        label="目标地址"
        rules={[{ required: true, whitespace: true, message: '请输入目标地址' }]}
      >
        <Input placeholder="https://staging.example.com" />
      </Form.Item>
      <Form.Item
        name="allowed_hosts"
        label="允许访问的其他域名（用逗号分隔）"
        extra="目标地址的域名会自动加入，不需要重复填写。"
      >
        <Input placeholder="api.example.com, cdn.example.com" />
      </Form.Item>
      <Form.Item name="is_default" label="设为默认环境" valuePropName="checked">
        <Switch />
      </Form.Item>

      <div className="ds-field" style={{ marginBottom: 20 }}>
        <div className="ds-label">
          环境变量
          <ActionButton
            size="small"
            onClick={() => setVariables((prev) => [...prev, { key: '', value: '', secret: false }])}
          >
            + 添加变量
          </ActionButton>
        </div>
        {needsSecrets ? (
          <Alert
            type="warning"
            showIcon
            message="目标地址已修改，请重新填写密钥"
            description="为避免把密钥发送到新的地址，已保存的密钥不能沿用。请重新输入，或移除这些变量。"
          />
        ) : null}
        <FocusSlot>
          {variables.length > 0 ? (
            <div className="ds-field">
              {variables.map((item, index) => (
                <div key={index} className="set-var-row">
                  <Input
                    aria-label={`变量 ${index + 1} 名称`}
                    placeholder="KEY_NAME"
                    value={item.key}
                    onChange={(event) => patch(index, { key: event.target.value })}
                  />
                  <Input
                    aria-label={`变量 ${index + 1} 的值`}
                    type={item.secret && item.value !== SECRET_MASK ? 'password' : 'text'}
                    autoComplete="off"
                    placeholder={item.secret ? '重新输入密钥' : '变量值'}
                    value={item.value}
                    onChange={(event) => patch(index, { value: event.target.value })}
                  />
                  <Checkbox
                    checked={item.secret}
                    onChange={({ target: { checked } }) =>
                      // 占位符不是真实内容，取消「密钥」后不能当作普通变量保存
                      patch(index, {
                        secret: checked,
                        value: checked || item.value === SECRET_MASK ? '' : item.value,
                      })
                    }
                  >
                    密钥
                  </Checkbox>
                  <ActionButton
                    size="small"
                    aria-label={`移除变量 ${item.key || index + 1}`}
                    onClick={() => setVariables((prev) => prev.filter((_, i) => i !== index))}
                  >
                    移除
                  </ActionButton>
                </div>
              ))}
            </div>
          ) : null}
        </FocusSlot>
      </div>
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 14 }} /> : null}
      <FormActions submitLabel="保存环境" saving={saving} onCancel={onCancel} />
    </Form>
  );
}

export function EnvironmentsTab({ pid, envs }: { pid: number; envs: Request<EnvView[]> }) {
  const { message } = AntdApp.useApp();
  const [editing, setEditing] = useState<EnvView | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const env = editing === 'new' ? null : editing;

  const openForm = (target: EnvView | 'new') => {
    setSaveError(null);
    setEditing(target);
  };

  const done = (text: string) => {
    void message.success(text);
    envs.reload();
  };
  const finish = ({ ok, error }: { ok: boolean; error: string | null }, text: string) => {
    if (ok) done(text);
    else if (error) void message.error(error);
  };

  const save = async (body: ApiSchemas['EnvInput']) => {
    setSaving(true);
    setSaveError(null);
    const { ok, error } = env
      ? await send(
          settingsClient.PATCH('/api/v1/environments/{id}', { params: { path: { id: env.id } }, body }),
          '保存失败，请检查填写的内容。',
          ENVIRONMENT_ERRORS,
        )
      : await send(
          settingsClient.POST('/api/v1/projects/{pid}/environments', {
            params: { path: { pid } },
            body,
          }),
          '创建失败，请检查填写的内容。',
          ENVIRONMENT_ERRORS,
        );
    setSaving(false);
    if (ok) {
      setEditing(null);
      done(env ? '测试环境已更新' : '测试环境已创建');
    } else {
      setSaveError(error);
    }
  };

  const remove = async (id: number) => {
    finish(
      await send(
        settingsClient.DELETE('/api/v1/environments/{id}', { params: { path: { id } } }),
        '删除失败，请稍后重试。',
        ENVIRONMENT_ERRORS,
      ),
      '测试环境已删除',
    );
  };

  const setDefault = async (item: EnvView) => {
    finish(
      await send(
        settingsClient.PATCH('/api/v1/environments/{id}', {
          params: { path: { id: item.id } },
          body: { is_default: true },
        }),
        '设置失败，请稍后重试。',
        ENVIRONMENT_ERRORS,
      ),
      `已将「${item.name}」设为默认环境`,
    );
  };

  return (
    <>
      <ListTab
        intro="保存各个被测环境的地址、允许访问的域名和变量。密钥加密保存，之后不再显示原文。"
        action={
          <ActionButton
            variant="primary"
            icon={<StudioIcon name="plus" size={14} />}
            onClick={() => openForm('new')}
          >
            新建环境
          </ActionButton>
        }
        request={envs}
        empty={{ title: '还没有测试环境', reason: '添加被测环境的地址后，才能对它执行测试。' }}
      >
        {(items) => (
          <ul className="ds-list set-list" aria-label="测试环境">
            {items.map((item) => (
              <li key={item.id} className="ds-list-item">
                <div className="ds-list-main">
                  <div className="ds-row">
                    <span className="ds-list-title">{item.name}</span>
                    {item.is_default ? <span className="ds-list-sub">默认环境</span> : null}
                  </div>
                  <div className="ds-list-sub mono">{item.base_url}</div>
                  <div className="ds-list-sub">
                    允许访问：{(item.allowed_hosts ?? []).join('、') || '未设置'}
                    {item.variables?.length ? ` · ${item.variables.length} 个变量` : ''}
                  </div>
                </div>
                <div className="ds-row">
                  {item.is_default ? null : (
                    <ActionButton size="small" onClick={() => void setDefault(item)}>
                      设为默认
                    </ActionButton>
                  )}
                  <ActionButton
                    size="small"
                    aria-label={`编辑 ${item.name}`}
                    onClick={() => openForm(item)}
                  >
                    编辑
                  </ActionButton>
                  <Popconfirm
                    title="删除这个测试环境？"
                    description={
                      item.is_default
                        ? '默认环境不能删除，请先把其他环境设为默认。'
                        : '删除后不能恢复。正在使用的环境不能删除。'
                    }
                    okText="确认删除"
                    cancelText="取消"
                    okButtonProps={{ disabled: item.is_default }}
                    onConfirm={() => remove(item.id)}
                  >
                    <ActionButton size="small" aria-label={`删除 ${item.name}`}>
                      删除
                    </ActionButton>
                  </Popconfirm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ListTab>
      <Modal
        title={env ? `编辑环境 · ${env.name}` : '新建测试环境'}
        open={editing !== null}
        width={560}
        footer={null}
        destroyOnHidden
        onCancel={saving ? undefined : () => setEditing(null)}
      >
        <div className="cx-app ds-portal">
          <EnvironmentForm
            key={env?.id ?? 'new'}
            env={env}
            isFirst={envs.data?.length === 0}
            saving={saving}
            error={saveError}
            onSave={(body) => void save(body)}
            onCancel={() => setEditing(null)}
          />
        </div>
      </Modal>
    </>
  );
}
