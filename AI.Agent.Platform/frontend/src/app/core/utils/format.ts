/** Formats a money amount using Intl; falls back gracefully when the currency is missing/invalid. */
export function formatMoney(amount: number | null | undefined, currency: string | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

export function toDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "11:30 AM" */
export function formatTime(value: string | Date): string {
  const d = value instanceof Date ? value : toDate(value);
  return d ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
}

/** "Fri 12 Dec" */
export function formatShortDate(value: string | Date): string {
  const d = value instanceof Date ? value : toDate(value);
  return d ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
}

/** Local calendar day key (YYYY-MM-DD) used for grouping. */
export function dayKey(value: string): string {
  const d = toDate(value);
  if (!d) return 'unknown';
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function entries(record: Record<string, unknown> | null | undefined): { key: string; value: string }[] {
  if (!record || typeof record !== 'object') return [];
  return Object.entries(record).map(([key, value]) => ({ key, value: displayValue(value) }));
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'demo';

/** Maps common status words to a badge tone. Purely presentational; no business logic. */
export function statusTone(status: string | null | undefined): Tone {
  const s = (status ?? '').toLowerCase();
  if (!s) return 'neutral';
  if (/(fail|error|reject|cancel|expired|unhealthy|critical|high|unknown|denied)/.test(s)) return 'danger';
  if (/(pending|await|requires|waiting|medium|processing|executing|assigned|open|mock)/.test(s)) return 'warning';
  if (/(complete|confirm|success|succeed|active|resolved|paid|healthy|indexed|ready|live|low|booked|enabled)/.test(s)) return 'success';
  return 'info';
}
