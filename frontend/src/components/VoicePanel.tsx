import type { AgentState } from '../types'
import { MicIcon, MicOffIcon, PhoneOffIcon, StopIcon } from './Icons'
import { Waveform } from './Waveform'

const LABELS: Record<AgentState, { title: string; hint: string }> = {
  idle: { title: 'Ready', hint: '' },
  connecting: { title: 'Connecting…', hint: 'Setting up your microphone and a secure line' },
  listening: { title: 'Listening', hint: 'Go ahead, I’m listening' },
  user_speaking: { title: 'Hearing you…', hint: 'Pause when you’re done speaking' },
  processing: { title: 'Thinking…', hint: 'Checking with the clinic system' },
  speaking: { title: 'Speaking', hint: 'Start talking any time to interrupt' },
  ended: { title: 'Conversation ended', hint: '' },
}

export function VoicePanel(props: {
  state: AgentState
  muted: boolean
  micAnalyser: AnalyserNode | null
  playerAnalyser: AnalyserNode | null
  onToggleMute: () => void
  onEnd: () => void
  onInterrupt: () => void
}) {
  const { state, muted } = props
  const speaking = state === 'speaking'
  const hearing = state === 'user_speaking'
  const label = muted && !speaking ? { title: 'Microphone muted', hint: 'Unmute to talk, or type below' } : LABELS[state]

  return (
    <section className="flex flex-col items-center rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="relative my-4 grid h-44 w-44 place-items-center">
        {(hearing || speaking || state === 'listening') && !muted && (
          <>
            <span className={`absolute inset-0 rounded-full ${speaking ? 'bg-brand-200' : 'bg-sky-200'} animate-pulse-ring`} />
            {(hearing || speaking) && (
              <span className={`absolute inset-0 rounded-full ${speaking ? 'bg-brand-200' : 'bg-sky-200'} animate-pulse-ring [animation-delay:0.8s]`} />
            )}
          </>
        )}
        <div
          className={`relative grid h-36 w-36 place-items-center rounded-full shadow-lg transition-colors duration-300 ${
            speaking ? 'bg-gradient-to-br from-brand-500 to-brand-700' : hearing ? 'bg-gradient-to-br from-sky-400 to-sky-600'
              : state === 'processing' ? 'bg-gradient-to-br from-amber-300 to-amber-500' : muted ? 'bg-slate-300' : 'bg-gradient-to-br from-slate-600 to-slate-800'
          }`}
        >
          {state === 'processing' ? (
            <div className="flex gap-1.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="animate-dot h-3 w-3 rounded-full bg-white" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          ) : muted ? (
            <MicOffIcon className="h-12 w-12 text-white" />
          ) : (
            <MicIcon className="h-12 w-12 text-white" />
          )}
        </div>
      </div>

      <div className="text-center" aria-live="polite">
        <p className="text-lg font-semibold text-slate-900">{label.title}</p>
        <p className="mt-0.5 h-5 text-sm text-slate-500">{label.hint}</p>
      </div>

      <div className="mt-4 w-full max-w-sm">
        {speaking ? (
          <Waveform analyser={props.playerAnalyser} color="#0d9488" active />
        ) : (
          <Waveform analyser={props.micAnalyser} color="#0284c7" active={!muted && state !== 'processing'} />
        )}
      </div>

      <div className="mt-6 flex items-center gap-4">
        <button
          onClick={props.onToggleMute}
          className={`grid h-14 w-14 place-items-center rounded-full border transition ${
            muted ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
          title={muted ? 'Unmute' : 'Mute'}
        >
          {muted ? <MicOffIcon className="h-6 w-6" /> : <MicIcon className="h-6 w-6" />}
        </button>
        {speaking && (
          <button
            onClick={props.onInterrupt}
            className="grid h-14 w-14 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50"
            aria-label="Stop the assistant speaking"
            title="Stop speaking"
          >
            <StopIcon className="h-5 w-5" />
          </button>
        )}
        <button
          onClick={props.onEnd}
          className="flex h-14 items-center gap-2 rounded-full bg-rose-600 px-6 font-medium text-white shadow-sm transition hover:bg-rose-700"
        >
          <PhoneOffIcon className="h-5 w-5" /> End
        </button>
      </div>
    </section>
  )
}
