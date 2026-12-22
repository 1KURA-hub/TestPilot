import { useRef } from 'react';

/** 值变为空时继续返回上一次的值，让抽屉在关闭动画期间保留内容。 */
export function useLast<T>(value: T | null): T | null {
  const last = useRef<T | null>(value);
  if (value !== null) last.current = value;
  return value ?? last.current;
}
