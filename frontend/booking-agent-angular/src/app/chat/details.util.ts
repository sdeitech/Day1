export interface DetailRow {
  label: string;
  value: string;
  isDate: boolean;
}
export interface DetailLine {
  name: string;
  quantity: number | null;
  total: number | null;
  options: string | null;
}
export interface DetailTotal {
  key: string;
  label: string;
  value: number;
  strong: boolean;
}
export interface DetailsView {
  rows: DetailRow[];
  lines: DetailLine[];
  totals: DetailTotal[];
  currency: string | null;
}

const TOTAL_KEYS: [string, string][] = [
  ['subtotal', 'Subtotal'],
  ['discount', 'Discount'],
  ['deliveryFee', 'Delivery'],
  ['tax', 'Tax'],
  ['total', 'Total'],
];
const HIDDEN = new Set(['id', 'actionId', 'currency', 'items', 'lines', 'kind', 'status']);

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

export function humanize(key: string): string {
  const s = key.replace(/Utc$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** Defensive view-model for the free-form `details` of a confirmation payload (appointment / reservation / order). */
export function summarizeDetails(details: unknown): DetailsView {
  const view: DetailsView = { rows: [], lines: [], totals: [], currency: null };
  if (!isRec(details)) return view;
  collect(details, view, 0);
  return view;
}

function collect(obj: Rec, view: DetailsView, depth: number): void {
  if (typeof obj['currency'] === 'string') view.currency = obj['currency'];
  const listRaw = obj['items'] ?? obj['lines'];
  if (Array.isArray(listRaw)) {
    for (const l of listRaw) {
      if (!isRec(l)) continue;
      const name = String(l['name'] ?? l['title'] ?? 'Item');
      view.lines.push({
        name,
        quantity: typeof l['quantity'] === 'number' ? l['quantity'] : null,
        total: typeof l['lineTotal'] === 'number' ? l['lineTotal'] : typeof l['unitPrice'] === 'number' ? l['unitPrice'] : null,
        options: typeof l['optionsText'] === 'string' && l['optionsText'] ? l['optionsText'] : null,
      });
    }
  }
  for (const [key, label] of TOTAL_KEYS) {
    const v = obj[key];
    if (typeof v === 'number' && !view.totals.some((t) => t.key === key)) {
      view.totals.push({ key, label, value: v, strong: key === 'total' });
    }
  }
  const totalKeys = new Set(TOTAL_KEYS.map(([k]) => k));
  for (const [key, v] of Object.entries(obj)) {
    if (HIDDEN.has(key) || totalKeys.has(key) || v === null || v === undefined || v === '') continue;
    if (isRec(v)) {
      if (depth < 2) collect(v, view, depth + 1);
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      view.rows.push({
        label: humanize(key),
        value: typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v),
        isDate: key.endsWith('Utc') && typeof v === 'string',
      });
    }
  }
}
