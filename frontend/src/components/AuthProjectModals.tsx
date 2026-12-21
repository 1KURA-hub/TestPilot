import { Alert, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { useSession } from '../contexts/SessionContext';

const isMockMode = import.meta.env.VITE_USE_MSW === 'true';

export function LoginModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const { login, createGuestSession, switching, creating } = useSession();
  const [form] = Form.useForm<{ username: string; password: string }>();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (values: { username: string; password: string }) => {
    setErrorMsg(null);
    const res = await login(values.username.trim(), values.password);
    if (res.ok) {
      form.resetFields();
      onClose();
      onSuccess?.();
    } else {
      setErrorMsg(res.error ?? '登录失败，请检查账号和密码');
    }
  };

  const handleDemoEnter = async () => {
    setErrorMsg(null);
    const created = await createGuestSession({ silent: true });
    if (created) {
      onClose();
      onSuccess?.();
    }
  };

  return (
    <Modal
      title="登录 TestPilot AI"
      open={open}
      footer={null}
      width={420}
      destroyOnClose
      onCancel={() => {
        setErrorMsg(null);
        onClose();
      }}
    >
      {errorMsg ? (
        <Alert
          type="error"
          showIcon
          message={errorMsg}
          style={{ marginBottom: 14 }}
        />
      ) : null}

      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => void handleSubmit(values)}
      >
        <Form.Item
          name="username"
          label="用户名"
          rules={[{ required: true, message: '请输入用户名' }]}
        >
          <Input size="large" placeholder="输入正式账号用户名" autoComplete="username" />
        </Form.Item>

        <Form.Item
          name="password"
          label="密码"
          rules={[{ required: true, message: '请输入密码' }]}
        >
          <Input.Password
            size="large"
            placeholder="输入密码"
            autoComplete="current-password"
          />
        </Form.Item>

        {isMockMode ? (
          <div
            style={{
              fontSize: 12,
              color: 'var(--text-muted)',
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 6,
              padding: '8px 10px',
              marginBottom: 14,
              lineHeight: 1.5,
            }}
          >
            Mock 演示账号：<span className="font-mono">demo / demo123</span>（含 3 个示例项目）
            <br />
            空项目体验账号：<span className="font-mono">newuser / demo123</span>
          </div>
        ) : null}

        <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="submit"
              className="btn primary grow"
              disabled={switching}
              style={{ justifyContent: 'center' }}
            >
              {switching ? '登录中...' : '登录'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={creating || switching}
              onClick={() => void handleDemoEnter()}
            >
              免登录体验
            </button>
          </div>
        </div>
      </Form>
    </Modal>
  );
}

export function CreateProjectModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const { createProject, switching } = useSession();
  const [form] = Form.useForm<{ name: string }>();

  const handleSubmit = async (values: { name: string }) => {
    const res = await createProject(values.name.trim());
    if (res) {
      form.resetFields();
      onClose();
      onCreated?.();
    }
  };

  return (
    <Modal
      title="新建项目"
      open={open}
      footer={null}
      width={440}
      destroyOnClose
      onCancel={onClose}
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onFinish={(values) => void handleSubmit(values)}
      >
        <Form.Item
          name="name"
          label="项目名称"
          rules={[
            { required: true, whitespace: true, message: '请输入项目名称' },
            { max: 100, message: '项目名称最多 100 个字符' },
          ]}
        >
          <Input size="large" placeholder="例如：支付结算服务" autoFocus />
        </Form.Item>

        <div className="cx-app" style={{ minHeight: 'auto', background: 'transparent' }}>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn primary" disabled={switching}>
              {switching ? '创建中...' : '创建项目'}
            </button>
          </div>
        </div>
      </Form>
    </Modal>
  );
}
