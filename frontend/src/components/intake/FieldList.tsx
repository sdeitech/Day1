import { useMemo, useState } from 'react'
import { Quote } from 'lucide-react'
import type { FieldResult, FieldStatus, ItemResult } from '../../types'
import { formatValue } from './status'
import { FieldStatusBadge } from './FieldStatusBadge'
import { cn } from '../../utils/cn'

type Filter = 'ALL' | FieldStatus

/** Every key with its status, value, verified quote and inference note, grouped by section. */
export function FieldList({ fields }: { fields: FieldResult[] }) {
  const [filter, setFilter] = useState<Filter>('ALL')
  const counts = useMemo(() => {
    const c = { ALL: fields.length, EXTRACTED: 0, INFERRED: 0, MISSING: 0 }
    fields.forEach((f) => c[f.status]++)
    return c
  }, [fields])
  const sections = useMemo(() => {
    const map = new Map<string, FieldResult[]>()
    fields
      .filter((f) => filter === 'ALL' || f.status === filter)
      .forEach((f) => map.set(f.section, [...(map.get(f.section) ?? []), f]))
    return [...map.entries()]
  }, [fields, filter])

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
        {(['ALL', 'EXTRACTED', 'INFERRED', 'MISSING'] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={cn(
              'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
              filter === f ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' : 'border-line text-muted hover:bg-surface-2',
            )}
          >
            {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()} ({counts[f]})
          </button>
        ))}
      </div>
      {sections.length === 0 && <p className="py-6 text-center text-sm text-muted">No keys with this status.</p>}
      <div className="space-y-4">
        {sections.map(([section, list]) => (
          <section key={section}>
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">{section}</h4>
            <div className="divide-y divide-line rounded-xl border border-line">
              {list.map((f) => (f.items ? <ListField key={f.key} field={f} /> : <ScalarField key={f.key} field={f} />))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

function Provenance({ evidence, note }: { evidence?: string; note?: string }) {
  if (!evidence && !note) return null
  return (
    <div className="mt-1 space-y-0.5 text-xs">
      {evidence && (
        <p className="flex items-start gap-1 text-muted">
          <Quote className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="italic">{evidence}</span>
        </p>
      )}
      {note && <p className="text-amber-700 dark:text-amber-400">{note}</p>}
    </div>
  )
}

function ScalarField({ field }: { field: FieldResult }) {
  return (
    <div className="px-3 py-2.5" data-testid={`field-${field.key}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted">
            {field.label}
            {field.required && <span className="text-red-500"> *</span>}
            <span className="ml-1.5 font-mono text-[10px] opacity-60">{field.key}</span>
          </p>
          <p className={cn('mt-0.5 text-sm break-words', field.status === 'MISSING' ? 'text-muted' : 'font-medium')}>{formatValue(field.value)}</p>
        </div>
        <FieldStatusBadge status={field.status} required={field.required} />
      </div>
      <Provenance evidence={field.evidence} note={field.note} />
    </div>
  )
}

function ListField({ field }: { field: FieldResult }) {
  const items = field.items ?? []
  return (
    <div className="px-3 py-2.5" data-testid={`field-${field.key}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-muted">
          {field.label}
          {field.required && <span className="text-red-500"> *</span>}
          <span className="ml-1.5 font-mono text-[10px] opacity-60">{field.key}[]</span>
        </p>
        <FieldStatusBadge status={field.status} required={field.required} />
      </div>
      {items.length === 0 ? (
        <p className="mt-0.5 text-sm text-muted">None found</p>
      ) : (
        <ul className="mt-1.5 space-y-1.5">
          {items.map((item, i) => (
            <ListItem key={i} item={item} />
          ))}
        </ul>
      )}
    </div>
  )
}

function ListItem({ item }: { item: ItemResult }) {
  if (!item.fields) {
    return (
      <li className="rounded-lg bg-surface-2/60 px-2.5 py-1.5">
        <div className="flex items-start justify-between gap-2">
          <span className="text-sm">{formatValue(item.value)}</span>
          <FieldStatusBadge status={item.status} small />
        </div>
        <Provenance evidence={item.evidence} note={item.note} />
      </li>
    )
  }
  return (
    <li className="rounded-lg bg-surface-2/60 px-2.5 py-2">
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
        {item.fields.map((f) => (
          <div key={f.key} className="min-w-0" title={[f.evidence && `“${f.evidence}”`, f.note].filter(Boolean).join('\n') || undefined}>
            <p className="text-[10px] uppercase tracking-wide text-muted">
              {f.label}
              {f.required && <span className="text-red-500"> *</span>}
            </p>
            <p className={cn('truncate text-sm', f.status === 'MISSING' && 'text-muted')}>{formatValue(f.value)}</p>
            <FieldStatusBadge status={f.status} required={f.required} small />
          </div>
        ))}
      </div>
    </li>
  )
}
