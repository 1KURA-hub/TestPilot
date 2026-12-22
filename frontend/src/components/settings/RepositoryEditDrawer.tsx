import { Alert, App as AntdApp, Drawer, Form } from 'antd';
import { useState } from 'react';
import type { ApiSchemas } from '../../api/client';
import { unwrap } from '../../api/requestErrors';
import { useRequest } from '../../api/useRequest';
import { ActionButton, FocusSlot } from '../ui';
import { useLast } from '../useLast';
import { FormActions, useOpenKey } from './FormParts';
import {
  emptyEditableRoot,
  parseRoots,
  toEditableRoot,
  type EditableRoot,
  type RepositoryView,
} from './repoConfig';
import { RepositoryFields, type RepositoryFormValues } from './RepositoryFields';
import { RootsEditor } from './RootsEditor';
import { REPOSITORY_ERRORS, send, settingsClient } from './settingsApi';

interface EditProps {
  repo: RepositoryView;
  saving: boolean;
  error: string | null;
  onError: (error: string | null) => void;
  onSave: (body: ApiSchemas['PatchRepository']) => void;
  onCancel: () => void;
}

function EditForm({ repo, saving, error, onError, onSave, onCancel }: EditProps) {
  const { message } = AntdApp.useApp();
  const [form] = Form.useForm<RepositoryFormValues>();
  const branch = Form.useWatch('default_branch', form);
  const workflow = Form.useWatch('workflow', form);
  const [roots, setRoots] = useState(() => repo.roots.map(toEditableRoot));
  // 没有修改过测试根时不提交，避免把自动识别的结果变成人工校正
  const [rootsChange, setRootsChange] = useState<'none' | 'edited' | 'cleared'>('none');

  const editRoots = (next: EditableRoot[]) => {
    setRoots(next);
    setRootsChange('edited');
  };

  const submit = (values: RepositoryFormValues) => {
    const body: ApiSchemas['PatchRepository'] = {};
    for (const key of ['full_name', 'default_branch', 'workflow'] as const) {
      const value = values[key].trim();
      if (value !== repo[key]) body[key] = value;
    }
    if (rootsChange === 'cleared') {
      body.roots = [];
    } else if (rootsChange === 'edited') {
      const result = parseRoots(roots);
      if ('error' in result) {
        onError(result.error);
        return;
      }
      body.roots = result.roots;
    }
    if (Object.keys(body).length === 0) {
      void message.info('没有需要保存的修改');
      return;
    }
    onSave(body);
  };

  const resetsSync =
    (branch !== undefined && branch.trim() !== repo.default_branch) ||
    (workflow !== undefined && workflow.trim() !== repo.workflow);

  return (
    <Form
      form={form}
      layout="vertical"
      requiredMark={false}
      initialValues={{
        full_name: repo.full_name,
        default_branch: repo.default_branch,
        workflow: repo.workflow,
      }}
      onFinish={submit}
    >
      <RepositoryFields />
      <div className="ds-field" style={{ gap: 14 }}>
        {resetsSync ? (
          <Alert
            type="warning"
            showIcon
            message="保存后需要重新识别"
            description="修改默认分支或工作流会清空现有的识别结果，需要在新的分支或工作流中重新运行识别步骤。"
          />
        ) : null}
        <div className="ds-between">
          <div className="ds-field set-intro" style={{ gap: 4 }}>
            <h3 className="ds-heading">人工校正测试根（可选）</h3>
            <p className="ds-hint">
              测试根是仓库中存放测试代码的目录。CI 没有识别正确时，可以在这里修改；修改后以这里的内容为准。
            </p>
          </div>
          <div className="ds-row">
            <ActionButton
              size="small"
              onClick={() => editRoots([...roots, emptyEditableRoot()])}
            >
              + 添加测试根
            </ActionButton>
            <ActionButton
              size="small"
              onClick={() => {
                setRoots([]);
                setRootsChange('cleared');
              }}
            >
              清除人工校正
            </ActionButton>
          </div>
        </div>
        <FocusSlot>
          {rootsChange === 'cleared' ? (
            <p className="ds-hint" role="status">
              保存后会清除全部人工校正，恢复为 CI 自动识别的结果。
            </p>
          ) : roots.length === 0 ? (
            <p className="ds-hint">还没有测试根。</p>
          ) : (
            <RootsEditor roots={roots} onChange={editRoots} />
          )}
        </FocusSlot>
        {error ? <Alert type="error" showIcon message={error} /> : null}
        <FormActions submitLabel="保存变更" saving={saving} onCancel={onCancel} />
      </div>
    </Form>
  );
}

/** 编辑前读取最新内容；读取失败时使用列表中的内容，保存时只提交修改过的字段 */
function EditContent(props: EditProps) {
  const { id } = props.repo;
  const latest = useRequest(`repository-${id}`, (signal) =>
    unwrap(
      settingsClient.GET('/api/v1/repositories/{rid}', { params: { path: { rid: id } }, signal }),
      '仓库配置加载失败。',
    ),
  );
  if (latest.loading) {
    return (
      <p className="ds-hint" role="status">
        正在读取最新的仓库配置…
      </p>
    );
  }
  return <EditForm {...props} repo={latest.data ?? props.repo} />;
}

export function RepositoryEditDrawer({
  repo: selected,
  onClose,
  onSaved,
}: {
  repo: RepositoryView | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { message } = AntdApp.useApp();
  const repo = useLast(selected);
  const openKey = useOpenKey(selected !== null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  const save = async (body: ApiSchemas['PatchRepository']) => {
    if (!repo) return;
    setSaving(true);
    setError(null);
    const result = await send(
      settingsClient.PATCH('/api/v1/repositories/{rid}', {
        params: { path: { rid: repo.id } },
        body,
      }),
      '保存失败，请检查填写的内容。',
      REPOSITORY_ERRORS,
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    void message.success(
      result.data?.status === 'waiting' ? '已保存，请在 CI 中重新运行识别步骤' : '仓库配置已保存',
    );
    onSaved();
  };

  return (
    <Drawer
      title={repo ? `编辑与人工校正 · ${repo.full_name}` : '编辑与人工校正'}
      width={680}
      open={selected !== null}
      destroyOnHidden
      onClose={saving ? undefined : close}
    >
      <div className="cx-app ds-portal">
        {repo ? (
          <EditContent
            key={openKey}
            repo={repo}
            saving={saving}
            error={error}
            onError={setError}
            onSave={(body) => void save(body)}
            onCancel={close}
          />
        ) : null}
      </div>
    </Drawer>
  );
}
