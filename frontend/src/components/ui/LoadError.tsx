import { ActionButton } from './ActionButton';
import { FocusSlot } from './FocusSlot';

/** 加载失败：原因和重试。没有失败时也要渲染，用来接收焦点。 */
export function LoadError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <FocusSlot>
      {message ? (
        <div className="ds-row" role="alert">
          <span className="ds-error">{message}</span>
          <ActionButton size="small" onClick={onRetry}>
            重试
          </ActionButton>
        </div>
      ) : null}
    </FocusSlot>
  );
}
