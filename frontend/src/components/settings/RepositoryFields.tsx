import { Form, Input } from 'antd';
import { BRANCH_RE, FULL_NAME_RE, WORKFLOW_RE } from './repoConfig';

export interface RepositoryFormValues {
  full_name: string;
  default_branch: string;
  workflow: string;
}

/** 接入与编辑仓库时共用的字段 */
export function RepositoryFields() {
  return (
    <>
      <Form.Item
        name="full_name"
        label="仓库全名（owner/repo）"
        rules={[
          { required: true, whitespace: true, message: '请输入仓库全名' },
          { pattern: FULL_NAME_RE, message: '格式应为 owner/repo' },
        ]}
      >
        <Input className="font-mono" placeholder="例如：acme/devflow-test" />
      </Form.Item>
      <Form.Item
        name="default_branch"
        label="默认分支"
        rules={[
          { required: true, whitespace: true, message: '请输入默认分支' },
          { pattern: BRANCH_RE, message: '分支名格式不正确' },
        ]}
      >
        <Input className="font-mono" placeholder="main" />
      </Form.Item>
      <Form.Item
        name="workflow"
        label="同步用的工作流文件"
        extra="平台只接受这个工作流在默认分支上传的结果。"
        rules={[
          { required: true, whitespace: true, message: '请输入工作流文件路径' },
          { pattern: WORKFLOW_RE, message: '必须是 .github/workflows/ 下的 .yml 或 .yaml 文件' },
        ]}
      >
        <Input className="font-mono" placeholder=".github/workflows/quality.yml" />
      </Form.Item>
    </>
  );
}
