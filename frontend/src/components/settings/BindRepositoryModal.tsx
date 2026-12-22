import { Alert, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { FormActions } from './FormParts';
import { GITHUB_ID_RE, type RepositoryView } from './repoConfig';
import { RepositoryFields, type RepositoryFormValues } from './RepositoryFields';
import { REPOSITORY_ERRORS, send, settingsClient } from './settingsApi';

type BindValues = RepositoryFormValues & { github_id: string };

export function BindRepositoryModal({
  pid,
  open,
  onClose,
  onBound,
}: {
  pid: number;
  open: boolean;
  onClose: () => void;
  onBound: (repo: RepositoryView) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  const bind = async (values: BindValues) => {
    setSaving(true);
    setError(null);
    const result = await send(
      settingsClient.POST('/api/v1/projects/{pid}/repositories', {
        params: { path: { pid } },
        body: {
          github_id: values.github_id.trim(),
          full_name: values.full_name.trim(),
          default_branch: values.default_branch.trim(),
          workflow: values.workflow.trim(),
        },
      }),
      '接入失败，请检查仓库 ID、名称、分支和工作流文件。',
      REPOSITORY_ERRORS,
    );
    setSaving(false);
    if (result.ok && result.data) onBound(result.data);
    else setError(result.error);
  };

  return (
    <Modal
      title="接入 GitHub 仓库（只读）"
      open={open}
      width={520}
      footer={null}
      destroyOnHidden
      onCancel={saving ? undefined : close}
    >
      <div className="cx-app ds-portal">
        {error ? <Alert type="error" showIcon message={error} /> : null}
        <Form<BindValues>
          layout="vertical"
          requiredMark={false}
          initialValues={{
            github_id: '',
            full_name: '',
            default_branch: 'main',
            workflow: '.github/workflows/quality.yml',
          }}
          onFinish={(values) => void bind(values)}
        >
          <Form.Item
            name="github_id"
            label="GitHub 仓库 ID"
            extra="仓库改名后 ID 不变，平台用它识别仓库。可以运行 gh api repos/owner/repo --jq .id 查看。"
            rules={[
              { required: true, whitespace: true, message: '请输入 GitHub 仓库 ID' },
              { pattern: GITHUB_ID_RE, message: '应为 1–20 位数字，不能以 0 开头' },
            ]}
          >
            <Input className="font-mono" placeholder="例如：123456789" />
          </Form.Item>
          <RepositoryFields />
          <FormActions submitLabel="确认绑定" saving={saving} onCancel={close} />
        </Form>
      </div>
    </Modal>
  );
}
