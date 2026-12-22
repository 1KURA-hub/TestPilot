import './design.css';

export type DesignStep = 'describe' | 'review' | 'verify';

const STEPS: Array<{ key: DesignStep; label: string }> = [
  { key: 'describe', label: '描述需求' },
  { key: 'review', label: '审核场景' },
  { key: 'verify', label: '验证与提交' },
];

/** 三步流程的进度条；未提供 onSelect 的步骤只展示、不可点击。 */
export function DesignSteps({
  current,
  onSelect,
}: {
  current: DesignStep;
  onSelect?: Partial<Record<DesignStep, () => void>>;
}) {
  const currentIndex = STEPS.findIndex((step) => step.key === current);
  return (
    <ol className="ds-steps" aria-label="设计步骤">
      {STEPS.map((step, index) => {
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
        const content = (
          <>
            <span className="ds-step-index" aria-hidden="true">
              {index + 1}
            </span>
            <span>{step.label}</span>
          </>
        );
        const select = state === 'current' ? undefined : onSelect?.[step.key];
        return (
          <li
            key={step.key}
            className={`ds-step ds-step--${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            {select ? (
              <button type="button" className="ds-step-body" onClick={select}>
                {content}
              </button>
            ) : (
              <span className="ds-step-body">{content}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
