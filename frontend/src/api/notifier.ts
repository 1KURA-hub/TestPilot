import { message } from 'antd';

export interface ApiNotifier {
  error: (content: string) => void;
  warning: (content: string) => void;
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
