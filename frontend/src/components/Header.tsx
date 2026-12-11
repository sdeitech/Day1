import type { ClinicInfo, ConnectionState } from '../types'
import { PlusIcon } from './Icons'

const CONN: Record<ConnectionState, { label: string; dot: string }> = {
  connected: { label: 'Connected', dot: 'bg-emerald-500' },
  connecting: { label: 'Connecting…', dot: 'bg-amber-400 animate-pulse' },
  reconnecting: { label: 'Reconnecting…', dot: 'bg-amber-500 animate-pulse' },
  disconnected: { label: 'Offline', dot: 'bg-slate-300' },
}

export function Header({ clinic, connection, active }: { clinic: ClinicInfo | null; connection: ConnectionState; active: boolean }) {
  const c = CONN[connection]
  return (
    <header className="border-b border-slate-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-700 text-white shadow-sm">
            <PlusIcon className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-slate-900 sm:text-lg">{clinic?.name ?? 'Clinic'}</h1>
            <p className="text-xs text-slate-500">Virtual Receptionist · Appointments by voice</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          {clinic?.phone && (
            <a href={`tel:${clinic.phone.replace(/\s/g, '')}`} className="hidden text-sm text-slate-600 hover:text-brand-700 sm:block">
              {clinic.phone}
            </a>
          )}
          {active && (
            <span className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600">
              <span className={`h-2 w-2 rounded-full ${c.dot}`} /> {c.label}
            </span>
          )}
        </div>
      </div>
    </header>
  )
}
