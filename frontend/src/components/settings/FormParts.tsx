import { Alert, App as AntdApp, Input, Modal } from 'antd';
import { useId, useRef, type ReactNode } from 'react';
import { StudioIcon } from '../StudioIcon';
import { ActionButton } from '../ui';

/** 不使用 AntD Form 的字段：标签通过 id 关联到输入框 */
export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="ds-field" style={{ gap: 4 }}>
      <label className="ds-hint" htmlFor={id}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** 弹窗和抽屉表单底部的操作 */
export function FormActions({
  submitLabel,
  saving,
  onCancel,
  onSubmit,
}: {
  submitLabel: string;
  saving: boolean;
  onCancel: () => void;
  /** 不传时作为表单的提交按钮 */
  onSubmit?: () => void;
}) {
  return (
    <div className="ds-actions">
      <ActionButton disabled={saving} onClick={onCancel}>
        取消
      </ActionButton>
      <ActionButton
        variant="primary"
        type={onSubmit ? 'button' : 'submit'}
        loading={saving}
        onClick={onSubmit}
      >
        {submitLabel}
      </ActionButton>
    </div>
  );
}

/** 每次打开时变化的 key。关闭动画期间再次打开时内容还没有销毁，用它清除上一次填写的内容。 */
export function useOpenKey(open: boolean): number {
  const state = useRef({ open: false, key: 0 });
  if (open && !state.current.open) state.current.key += 1;
  state.current.open = open;
  return state.current.key;
}

/** 复制文字并提示结果 */
export function useCopy() {
  const { message } = AntdApp.useApp();
  return async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      void message.success(done);
    } catch {
      void message.warning('浏览器不允许自动复制，请手动选中后复制');
    }
  };
}

/** 新凭证的原文，只显示一次 */
export function IssuedTokenModal({
  title,
  token,
  onClose,
}: {
  title: string;
  token: string | null;
  onClose: () => void;
}) {
  const copy = useCopy();
  return (
    <Modal
      title={title}
      open={token !== null}
      footer={null}
      width={480}
      maskClosable={false}
      destroyOnHidden
      onCancel={onClose}
    >
      <div className="cx-app ds-portal">
        <Alert type="warning" showIcon message="凭证原文只显示这一次，关闭后无法再次查看" />
        <Input.TextArea
          readOnly
          aria-label="凭证原文"
          autoSize={{ minRows: 2, maxRows: 4 }}
          value={token ?? ''}
          className="font-mono"
        />
        <div className="ds-actions">
          <ActionButton
            icon={<StudioIcon name="copy" size={14} />}
            onClick={() => void copy(token ?? '', '凭证已复制')}
          >
            复制凭证
          </ActionButton>
          <ActionButton variant="primary" onClick={onClose}>
            我已保存，关闭
          </ActionButton>
        </div>
      </div>
    </Modal>
  );
}
