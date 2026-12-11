import { useEffect, useState } from 'react'
import { BookingCard } from './components/BookingCard'
import { EmergencyBanner, ErrorToast, HandoverBanner } from './components/Banners'
import { Header } from './components/Header'
import { Transcript } from './components/Transcript'
import { VoicePanel } from './components/VoicePanel'
import { Welcome } from './components/Welcome'
import { useVoiceAgent } from './hooks/useVoiceAgent'
import { api } from './lib/api'
import type { ClinicInfo } from './types'

export default function App() {
  const agent = useVoiceAgent()
  const [clinic, setClinic] = useState<ClinicInfo | null>(null)
  const [clinicError, setClinicError] = useState<string | null>(null)

  useEffect(() => {
    api.clinic().then(setClinic).catch((e) => setClinicError(e.message))
  }, [])

  const inCall = agent.state !== 'idle' && agent.state !== 'ended' && agent.state !== 'connecting'
  const showWelcome = !inCall

  return (
    <div className="flex min-h-full flex-col">
      <Header clinic={clinic} connection={agent.connection} active={inCall} />
      <main className="flex-1">
        <div className="mx-auto max-w-6xl space-y-3 px-4 pt-4 sm:px-6">
          {clinicError && <ErrorToast message={clinicError} onClose={() => setClinicError(null)} />}
          {agent.error && <ErrorToast message={agent.error} onClose={agent.dismissError} />}
          {agent.emergency && <EmergencyBanner number={clinic?.emergency_number ?? '112'} />}
          {agent.handover && <HandoverBanner phone={clinic?.phone ?? null} />}
        </div>

        {showWelcome ? (
          <Welcome
            clinic={clinic}
            starting={agent.state === 'connecting'}
            ended={agent.state === 'ended'}
            onStart={(transcriptConsent) => agent.start({ transcriptConsent })}
          />
        ) : (
          <div className="mx-auto grid max-w-6xl gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="space-y-5">
              <VoicePanel
                state={agent.state}
                muted={agent.muted}
                micAnalyser={agent.micAnalyser}
                playerAnalyser={agent.playerAnalyser}
                onToggleMute={agent.toggleMute}
                onEnd={agent.end}
                onInterrupt={agent.interrupt}
              />
              <BookingCard context={agent.context} />
            </div>
            <Transcript messages={agent.messages} onSend={agent.sendText} disabled={!inCall || agent.connection !== 'connected'} />
          </div>
        )}
      </main>
      <footer className="py-4 text-center text-xs text-slate-400">
        Ava is an AI assistant and cannot give medical advice. For emergencies call {clinic?.emergency_number ?? '112'}.
      </footer>
    </div>
  )
}
