import type { BookingContext } from '../types'

const STATUS: Record<string, { label: string; cls: string }> = {
  booked: { label: 'Booked', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  rescheduled: { label: 'Rescheduled', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  cancelled: { label: 'Cancelled', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  awaiting_confirmation: { label: 'Awaiting your confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  awaiting_reschedule_confirmation: { label: 'Awaiting your confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  awaiting_cancel_confirmation: { label: 'Awaiting your confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
}

const INTENTS: Record<string, string> = {
  book_appointment: 'Book an appointment',
  reschedule_appointment: 'Reschedule',
  cancel_appointment: 'Cancel appointment',
  check_appointment: 'Check appointment',
  doctor_information: 'Doctor information',
  general_question: 'General question',
}

function formatDate(iso?: string | null) {
  if (!iso) return null
  const d = new Date(`${iso}T00:00:00`)
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

export function BookingCard({ context }: { context: BookingContext }) {
  const rows: [string, string | null | undefined][] = [
    ['Request', context.intent ? INTENTS[context.intent] ?? context.intent : null],
    ['Specialty', context.specialty],
    ['Doctor', context.doctor],
    ['Date', formatDate(context.preferred_date)],
    ['Time', context.time_preference && context.time_preference !== 'any' ? context.time_preference : null],
    ['Patient', context.patient_name],
  ]
  const filled = rows.filter(([, v]) => v)
  const status = context.booking_status ? STATUS[context.booking_status] : null

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">Your request</h2>
        {status && <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.cls}`}>{status.label}</span>}
      </div>
      {filled.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Details you share will be collected here.</p>
      ) : (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
          {filled.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs text-slate-500">{k}</dt>
              <dd className="font-medium capitalize text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {context.appointment_code && (
        <div className="mt-4 rounded-2xl bg-brand-50 px-4 py-3">
          <p className="text-xs text-brand-800">Appointment reference</p>
          <p className="font-mono text-lg font-semibold tracking-wide text-brand-900">{context.appointment_code}</p>
        </div>
      )}
    </section>
  )
}
