import { AlertIcon, UserIcon } from './Icons'

export function ErrorToast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="flex-1">{message}</p>
      <button onClick={onClose} className="text-rose-500 hover:text-rose-700" aria-label="Dismiss">✕</button>
    </div>
  )
}

export function EmergencyBanner({ number }: { number: string }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-red-300 bg-red-600 px-4 py-3 text-sm text-white shadow">
      <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
      <div>
        <p className="font-semibold">If this is a medical emergency, call {number} now.</p>
        <p className="text-red-100">Or go to your nearest emergency department. Do not wait for an appointment.</p>
      </div>
      <a href={`tel:${number}`} className="ml-auto shrink-0 rounded-xl bg-white px-3 py-1.5 font-semibold text-red-700">Call {number}</a>
    </div>
  )
}

export function HandoverBanner({ phone }: { phone: string | null }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
      <UserIcon className="mt-0.5 h-4 w-4 shrink-0" />
      <p>
        A receptionist has been notified and will take over your request.
        {phone && <> You can also call us directly on <a className="font-semibold underline" href={`tel:${phone.replace(/\s/g, '')}`}>{phone}</a>.</>}
      </p>
    </div>
  )
}
