import { CheckCircle2, CircleDashed, Sparkles } from 'lucide-react'
import type { FieldStatus } from '../../types'
import { statusMeta } from './status'
import { cn } from '../../utils/cn'

const icons = { EXTRACTED: CheckCircle2, INFERRED: Sparkles, MISSING: CircleDashed }

export function FieldStatusBadge({ status, required, small }: { status: FieldStatus; required?: boolean; small?: boolean }) {
  const meta = statusMeta[status]
  const Icon = icons[status]
  const missingRequired = status === 'MISSING' && required
  return (
    <span
      title={meta.hint}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full font-medium',
        small ? 'px-1.5 py-0 text-[10px]' : 'px-2 py-0.5 text-xs',
        missingRequired ? 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300' : meta.cls,
      )}
    >
      <Icon className={small ? 'h-2.5 w-2.5' : 'h-3 w-3'} />
      {meta.label}
    </span>
  )
}
