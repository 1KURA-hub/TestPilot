import { message } from 'antd';

export interface RateLimitInfo {
  message: string;
  retryAfterSeconds: number | null;
  remaining: number | null;
  requestId?: string;
}

export interface ApiNotifier {
  error: (content: string) => void;
  warning: (content: string) => void;
  rateLimit?: (info: RateLimitInfo) => void;
}

let registeredNotifier: ApiNotifier | null = null;

export function registerApiNotifier(notifier: ApiNotifier | null): void {
  registeredNotifier = notifier;
}

export function notifyApiError(content: string): void {
  if (registeredNotifier) {
    registeredNotifier.error(content);
    return;
  }
  void message.error(content);
}

export function notifyApiWarning(content: string): void {
  if (registeredNotifier) {
    registeredNotifier.warning(content);
    return;
  }
  void message.warning(content);
}

export function notifyRateLimit(info: RateLimitInfo): void {
  if (registeredNotifier?.rateLimit) {
    registeredNotifier.rateLimit(info);
    return;
  }
  const parts = [info.message];
  if (info.retryAfterSeconds !== null) {
    parts.push(`请在 ${info.retryAfterSeconds} 秒后重试`);
  }
  if (info.remaining !== null) {
    parts.push(`剩余配额: ${info.remaining}`);
  }
  if (info.requestId) {
    parts.push(`请求ID: ${info.requestId}`);
  }
  notifyApiWarning(parts.join('，'));
}
