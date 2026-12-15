import { Copy, Download } from 'lucide-react'
import type { GeneratedDocument } from '../../types'
import { Button } from '../ui/Button'
import { useToast } from '../../contexts/ToastContext'
import { cn } from '../../utils/cn'

const sectionLetters: Record<string, string> = { S: 'S', O: 'O', A: 'A', P: 'P' }

/** The generated note (SOAP or summary). Inferred lines are highlighted, missing ones greyed out. */
export function DocumentView({ doc, filename }: { doc: GeneratedDocument; filename: string }) {
  const toast = useToast()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(doc.text)
      toast.success('Copied to clipboard')
    } catch {
      toast.error('Could not access the clipboard')
    }
  }
  const download = () => {
    const url = URL.createObjectURL(new Blob([doc.text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${filename}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{doc.title}</h3>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" icon={<Copy className="h-3.5 w-3.5" />} onClick={copy}>
            Copy
          </Button>
          <Button size="sm" variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={download}>
            .txt
          </Button>
        </div>
      </div>
      <div className="space-y-4">
        {doc.sections.map((s) => (
          <section key={s.key}>
            <h4 className="mb-1 flex items-center gap-2 text-sm font-semibold">
              {sectionLetters[s.key] && (
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-xs text-white">{sectionLetters[s.key]}</span>
              )}
              {s.heading}
            </h4>
            <ul className="space-y-0.5 text-sm">
              {s.lines.map((l, i) => (
                <li
                  key={i}
                  className={cn(
                    'rounded px-1.5 py-0.5',
                    l.status === 'INFERRED' && 'bg-amber-50 dark:bg-amber-950/30',
                    l.status === 'MISSING' && 'text-muted',
                  )}
                  title={l.status === 'INFERRED' ? 'Inferred — please verify' : l.status === 'MISSING' ? 'Not in the input' : undefined}
                >
                  <span className="text-muted">{l.label}:</span>{' '}
                  <span className={cn(l.status === 'MISSING' && 'italic')}>{l.text}</span>
                  {l.status === 'INFERRED' && <span className="ml-1.5 text-[10px] font-medium uppercase text-amber-700 dark:text-amber-400">inferred</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted">
        Built only from the verified fields above — nothing is added by the AI. Review before saving to a record.
      </p>
    </div>
  )
}
