import { useState, type ReactNode } from 'react';
import { LoginModal } from './AuthProjectModals';
import { ActionButton } from './ui';

/** 只读模式下代替提交区：一句说明和「登录」按钮 */
export function LoginPrompt({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ds-row">
      <span className="ds-hint">{children}</span>
      <ActionButton onClick={() => setOpen(true)}>登录</ActionButton>
      <LoginModal open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
