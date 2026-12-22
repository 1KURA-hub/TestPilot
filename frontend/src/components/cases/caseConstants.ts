export function formatDateTime(value: string | null | undefined): string {
  if (!value) {
    return '--';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function extractBugId(text: string): string | null {
  const match = /BUG-\d+/.exec(text);
  return match ? match[0] : null;
}
