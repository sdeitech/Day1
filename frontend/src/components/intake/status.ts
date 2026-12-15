import type { FieldStatus, FieldValue } from '../../types'

export const statusMeta: Record<FieldStatus, { label: string; cls: string; dot: string; hint: string }> = {
  EXTRACTED: {
    label: 'Extracted',
    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    hint: 'Stated in the input; the quote was verified.',
  },
  INFERRED: {
    label: 'Inferred',
    cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    dot: 'bg-amber-500',
    hint: 'Derived from the input (conversion, relative date, abbreviation…). Please verify.',
  },
  MISSING: {
    label: 'Missing',
    cls: 'bg-surface-2 text-muted',
    dot: 'bg-line',
    hint: 'Not found in the input.',
  },
}

export function formatValue(v: FieldValue | undefined): string {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return String(v)
}
