import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, Keyboard, Mic, Plus, Trash2 } from 'lucide-react'
import type { ExtractionSchema, ExtractionSessionDetail, InputMode } from '../types'
import { useAsync } from '../hooks/useAsync'
import { extractionService } from '../services/extractionService'
import { errorMessage } from '../services/api'
import { useToast } from '../contexts/ToastContext'
import { relativeTime, formatDateTime } from '../utils/format'
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/Modal'
import { Composer } from '../components/intake/Composer'
import { FieldList } from '../components/intake/FieldList'
import { DocumentView } from '../components/intake/DocumentView'
import { FieldStatusBadge } from '../components/intake/FieldStatusBadge'
import { statusMeta } from '../components/intake/status'
import { cn } from '../utils/cn'

const EXAMPLES: Record<string, string> = {
  clinical_consult:
    'Patient Ravi Kumar, ID MRN-4471, 45 year old male, came with chest pain for 3 days, worse on exertion. BP 150 over 95. ' +
    'Known diabetic for 10 years, father had a heart attack. Continue metformin 500 mg BD. Start amlodipine 5 mg once daily. ' +
    'Stop ibuprofen. Order ECG and lipid profile. Impression: stable angina, rule out ACS. Review in two weeks.',
  shipment_booking:
    "Hi, this is Priya Sharma from Sunrise Textiles. We need to move 40 cartons of cotton garments from Tiruppur, 641601 to Delhi, " +
    'pin 110020. Total weight about 1.2 tonnes, each carton 60 by 40 by 40 cm. Nothing hazardous. Pickup tomorrow please, ' +
    'a 17 foot truck should do. Please add insurance. You can reach me on 98450 12345.',
}

export default function IntakePage() {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const selectedId = params.get('id') ? Number(params.get('id')) : null
  const [schemaId, setSchemaId] = useState(params.get('schema') ?? 'clinical_consult')
  const [busy, setBusy] = useState(false)
  const [toDelete, setToDelete] = useState<number | null>(null)

  const config = useAsync(() => extractionService.config(), [])
  const sessions = useAsync(() => extractionService.list({ schema: schemaId, size: 30 }), [schemaId])
  const detail = useAsync<ExtractionSessionDetail | null>(
    () => (selectedId ? extractionService.get(selectedId) : Promise.resolve(null)),
    [selectedId],
  )

  const schema: ExtractionSchema | undefined = config.data?.schemas.find((s) => s.id === schemaId)
  const current = detail.data && detail.data.session.schemaId === schemaId ? detail.data : null

  const select = (id: number | null) => {
    const next = new URLSearchParams(params)
    if (id) next.set('id', String(id))
    else next.delete('id')
    next.set('schema', schemaId)
    setParams(next, { replace: false })
  }

  const switchSchema = (id: string) => {
    setSchemaId(id)
    setParams(new URLSearchParams({ schema: id }))
  }

  const transcribe = useCallback((audio: Blob) => extractionService.transcribe(audio, schemaId), [schemaId])

  const submit = async (text: string, mode: InputMode) => {
    setBusy(true)
    try {
      const res = current ? await extractionService.addInput(current.session.id, text, mode) : await extractionService.create(schemaId, text, mode)
      detail.setData(res)
      if (!current) select(res.session.id)
      sessions.reload()
      return true
    } catch (e) {
      toast.error(errorMessage(e))
      return false
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (toDelete == null) return
    try {
      await extractionService.remove(toDelete)
      toast.success('Record deleted')
      if (toDelete === selectedId) select(null)
      sessions.reload()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setToDelete(null)
    }
  }

  if (config.loading) return <Spinner />
  if (config.error || !config.data) return <ErrorBanner message={config.error ?? 'Could not load the intake agent.'} onRetry={config.reload} />
  const cfg = config.data

  return (
    <div>
      <PageHeader
        title="Intake Agent"
        subtitle="Speak or type a consultation or a shipment request. Each key is marked Extracted, Inferred or Missing, and a note is drafted from the verified fields."
        actions={
          <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => select(null)} disabled={!selectedId}>
            New record
          </Button>
        }
      />

      {!cfg.aiConfigured && (
        <div className="mb-4">
          <ErrorBanner message="The AI is not configured on the server (OPENAI_API_KEY), so extraction is unavailable." />
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Record type">
        {cfg.schemas.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={s.id === schemaId}
            onClick={() => switchSchema(s.id)}
            className={cn(
              'rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors',
              s.id === schemaId ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' : 'border-line bg-surface text-muted hover:bg-surface-2',
            )}
          >
            {s.name}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        {/* Records */}
        <Card className="h-fit p-2">
          <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Records</p>
          {sessions.loading && !sessions.data ? (
            <Spinner />
          ) : sessions.error ? (
            <div className="p-2"><ErrorBanner message={sessions.error} onRetry={sessions.reload} /></div>
          ) : !sessions.data?.content.length ? (
            <p className="px-2 py-4 text-sm text-muted">No records yet.</p>
          ) : (
            <ul className="space-y-0.5">
              {sessions.data.content.map((s) => (
                <li key={s.id} className="group relative">
                  <button
                    onClick={() => select(s.id)}
                    className={cn('w-full rounded-lg px-2.5 py-2 text-left transition-colors', s.id === selectedId ? 'bg-indigo-50 dark:bg-indigo-950/50' : 'hover:bg-surface-2')}
                  >
                    <p className="truncate pr-6 text-sm font-medium">{s.title}</p>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                      <span className="text-emerald-700 dark:text-emerald-400">{s.extracted}E</span>
                      <span className="text-amber-700 dark:text-amber-400">{s.inferred}I</span>
                      <span>{s.missing}M</span>
                      {s.complete ? (
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" aria-label="All required keys present" />
                      ) : (
                        <span className="text-red-600">{s.missingRequired} req. missing</span>
                      )}
                      <span className="ml-auto">{relativeTime(s.updatedAt)}</span>
                    </div>
                  </button>
                  <button
                    onClick={() => setToDelete(s.id)}
                    className="absolute right-2 top-2 rounded p-1 text-muted opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                    aria-label={`Delete ${s.title}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-5">
          {/* Composer */}
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold">{current ? `Add to: ${current.session.title}` : `New ${schema?.name.toLowerCase() ?? 'record'}`}</h2>
                <p className="text-xs text-muted">
                  {current
                    ? 'Dictate or type the missing details or corrections. All inputs are re-read and every key is re-evaluated.'
                    : schema?.description}
                </p>
              </div>
              {!current && EXAMPLES[schemaId] && (
                <Button size="sm" variant="ghost" onClick={() => submit(EXAMPLES[schemaId], 'TEXT')} disabled={busy || !cfg.aiConfigured}>
                  Try an example
                </Button>
              )}
            </div>
            <Composer
              key={`${schemaId}-${current?.session.id ?? 'new'}`}
              placeholder={current ? 'e.g. "Diagnosis is stable angina. Ibuprofen was 400 mg twice daily."' : schemaId === 'clinical_consult' ? 'Paste or dictate the consultation…' : 'Paste or dictate the customer request…'}
              submitLabel={current ? 'Add & re-extract' : 'Extract'}
              busy={busy}
              disabled={!cfg.aiConfigured}
              maxChars={cfg.maxInputChars}
              serverTranscription={cfg.transcriptionAvailable}
              transcribe={transcribe}
              onSubmit={submit}
            />
          </Card>

          {selectedId && detail.loading && !current && <Spinner />}
          {selectedId && detail.error && <ErrorBanner message={detail.error} onRetry={detail.reload} />}
          {!selectedId && !busy && (
            <Card>
              <EmptyState
                icon={<FileText className="h-6 w-6" />}
                title="No record open"
                description="Submit text or a voice recording above, or open a previous record from the list."
              />
            </Card>
          )}
          {current && <SessionView detail={current} />}
        </div>
      </div>

      <ConfirmDialog
        open={toDelete != null}
        title="Delete record"
        message="This permanently deletes the record, its inputs and the generated note."
        confirmLabel="Delete"
        danger
        onConfirm={remove}
        onClose={() => setToDelete(null)}
      />
    </div>
  )
}

function SessionView({ detail }: { detail: ExtractionSessionDetail }) {
  const { result, document: doc, session, inputs } = detail
  const s = result.summary
  return (
    <>
      {/* Status overview */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-3">
          {(['EXTRACTED', 'INFERRED', 'MISSING'] as const).map((st) => (
            <div key={st} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2" title={statusMeta[st].hint}>
              <span className={cn('h-2.5 w-2.5 rounded-full', statusMeta[st].dot)} />
              <span className="text-sm text-muted">{statusMeta[st].label}</span>
              <span className="text-lg font-semibold">{st === 'EXTRACTED' ? s.extracted : st === 'INFERRED' ? s.inferred : s.missing}</span>
            </div>
          ))}
          <span className="text-xs text-muted">of {s.total} keys · revision {session.revision}</span>
          <div className="ml-auto">
            {s.complete ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" /> All required keys present
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-sm font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300">
                <AlertTriangle className="h-4 w-4" /> {s.missingRequired.length} required missing
              </span>
            )}
          </div>
        </div>
        {!s.complete && (
          <p className="mt-3 text-xs text-muted">
            Still needed: <span className="font-mono text-fg">{s.missingRequired.join(', ')}</span>
          </p>
        )}
        {result.changes.length > 0 && (
          <div className="mt-3 rounded-lg bg-indigo-50 p-3 text-xs dark:bg-indigo-950/40">
            <p className="mb-1.5 font-medium text-indigo-800 dark:text-indigo-300">Changed by the latest input</p>
            <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
              {result.changes.map((c) => (
                <li key={c.key} className="flex items-center gap-1.5">
                  <span className="font-medium">{c.label}</span>
                  {c.from !== c.to ? (
                    <>
                      <FieldStatusBadge status={c.from} small />
                      <ArrowRight className="h-3 w-3 text-muted" />
                      <FieldStatusBadge status={c.to} small />
                    </>
                  ) : (
                    <span className="text-muted">value updated</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {result.warnings.length > 0 && (
          <ul className="mt-3 space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            {result.warnings.map((w, i) => (
              <li key={i} className="flex gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                <span>
                  <span className="font-mono">{w.key}</span>: {w.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-3 font-semibold">Extracted fields</h3>
          <FieldList fields={result.fields} />
        </Card>
        <Card className="h-fit p-4 xl:sticky xl:top-4">
          <DocumentView doc={doc} filename={`${doc.type.toLowerCase()}-${session.id}`} />
        </Card>
      </div>

      <Card className="p-4">
        <h3 className="mb-2 font-semibold">Inputs ({inputs.length})</h3>
        <ol className="space-y-2">
          {inputs.map((i) => (
            <li key={i.seq} className="rounded-lg border border-line p-3">
              <p className="mb-1 flex items-center gap-1.5 text-xs text-muted">
                {i.mode === 'VOICE' ? <Mic className="h-3.5 w-3.5" /> : <Keyboard className="h-3.5 w-3.5" />}
                Input {i.seq} · {i.mode === 'VOICE' ? 'voice transcript' : 'typed'} · {formatDateTime(i.createdAt)}
              </p>
              <p className="whitespace-pre-wrap text-sm">{i.content}</p>
            </li>
          ))}
        </ol>
      </Card>
    </>
  )
}
