import { useState } from 'react'
import type { ClinicInfo } from '../types'
import { MicIcon, ShieldIcon } from './Icons'

export function Welcome({ clinic, onStart, starting, ended }: { clinic: ClinicInfo | null; onStart: (transcriptConsent: boolean) => void; starting: boolean; ended: boolean }) {
  const [voiceConsent, setVoiceConsent] = useState(false)
  const [transcriptConsent, setTranscriptConsent] = useState(true)

  return (
    <div className="mx-auto grid max-w-5xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:py-16">
      <div>
        <span className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-800">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-500" /> Available 24/7
        </span>
        <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          {ended ? 'Thank you for calling.' : 'Book your appointment just by talking.'}
        </h2>
        <p className="mt-4 text-base leading-relaxed text-slate-600">
          {ended
            ? 'Your conversation has ended. You can start a new one any time.'
            : `Hi, I'm Ava, the virtual receptionist at ${clinic?.name ?? 'our clinic'}. I can find the right specialist, check real-time availability, and book, reschedule or cancel appointments for you.`}
        </p>
        <ul className="mt-6 space-y-2 text-sm text-slate-600">
          {['“I need a cardiologist tomorrow morning”', '“Move my appointment APT-10021 to Friday”', '“Which dermatologists are available this week?”'].map((t) => (
            <li key={t} className="flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-brand-500" />{t}</li>
          ))}
        </ul>
        {clinic && (
          <p className="mt-6 text-xs text-slate-500">
            In an emergency, do not use this service. Call <span className="font-semibold">{clinic.emergency_number}</span>.
          </p>
        )}
      </div>

      <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ShieldIcon className="h-4 w-4 text-brand-700" /> Before we begin
        </div>
        <label className="mt-4 flex cursor-pointer gap-3 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/40">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={voiceConsent} onChange={(e) => setVoiceConsent(e.target.checked)} />
          <span>
            <span className="font-medium text-slate-900">I agree to my voice being processed</span> to understand my request.
            Audio is transcribed and not stored.
          </span>
        </label>
        <label className="mt-3 flex cursor-pointer gap-3 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/40">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-700" checked={transcriptConsent} onChange={(e) => setTranscriptConsent(e.target.checked)} />
          <span>
            <span className="font-medium text-slate-900">Keep a transcript</span> for quality and so staff can help if I'm transferred
            (deleted automatically after the retention period). Optional.
          </span>
        </label>
        <button
          onClick={() => onStart(transcriptConsent)}
          disabled={!voiceConsent || starting}
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-700 px-6 py-4 text-base font-semibold text-white shadow-sm transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <MicIcon className="h-5 w-5" /> {starting ? 'Starting…' : ended ? 'Start a new conversation' : 'Start conversation'}
        </button>
        <p className="mt-3 text-center text-xs text-slate-500">Your browser will ask for microphone permission.</p>
      </div>
    </div>
  )
}
