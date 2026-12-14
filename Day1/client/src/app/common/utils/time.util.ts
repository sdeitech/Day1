/** Small date/duration formatters used across the UI. */

export const clockTime = (t: number | string): string =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** "just now", "5 min ago", "3 h ago", "12 Dec". */
export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** "in 5 min", "in 2 h", "any moment". */
export function timeUntil(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m <= 0) return 'any moment';
  if (m < 60) return `in ${m} min`;
  return `in ${Math.round(m / 60)} h`;
}

/** 1.2s, 9.8s, 14s. */
export const seconds = (ms: number): string => (ms < 10_000 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)) + 's';
