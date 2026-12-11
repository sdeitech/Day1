import { useEffect, useState } from 'react'
import ChatPanel from './components/ChatPanel.jsx'
import DomainPicker from './components/DomainPicker.jsx'
import StatePanel from './components/StatePanel.jsx'
import { createSession, listDomains, sendMessage } from './api.js'
import { SUPPORTED_VOICE_LANGUAGES, useTextToSpeech } from './useVoice.js'
import { IconRefresh, IconSparkles, IconVolumeOff, IconVolumeOn } from './icons.jsx'

export default function App() {
  const [domains, setDomains] = useState([])
  const [selectedDomain, setSelectedDomain] = useState('')
  const [sessionId, setSessionId] = useState(null)
  const [messages, setMessages] = useState([])
  const [bookingState, setBookingState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [voiceLang, setVoiceLang] = useState('en-US')
  const tts = useTextToSpeech({ lang: voiceLang })

  useEffect(() => {
    listDomains()
      .then((result) => {
        setDomains(result)
        if (result.length > 0) setSelectedDomain(result[0].key)
      })
      .catch((err) => setLoadError(err.message))
  }, [])

  async function handleStart() {
    setBusy(true)
    try {
      const session = await createSession(selectedDomain)
      setSessionId(session.session_id)
      setMessages([{ role: 'agent', text: session.greeting, ts: Date.now() }])
      setBookingState(null)
      tts.speak(session.greeting)
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'system', text: `Could not start session: ${err.message}`, ts: Date.now() }])
    } finally {
      setBusy(false)
    }
  }

  function handleNewChat() {
    setSessionId(null)
    setMessages([])
    setBookingState(null)
    tts.cancel()
  }

  async function handleSend(text) {
    if (!sessionId) return
    setMessages((prev) => [...prev, { role: 'user', text, ts: Date.now() }])
    setBusy(true)
    try {
      const result = await sendMessage(sessionId, text)
      setMessages((prev) => [...prev, { role: 'agent', text: result.reply, ts: Date.now() }])
      setBookingState(result.state)
      tts.speak(result.reply)
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'system', text: `Error: ${err.message}`, ts: Date.now() }])
    } finally {
      setBusy(false)
    }
  }

  const activeDomain = domains.find((d) => d.key === selectedDomain)

  return (
    <div className="app">
      <header className="app-header">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true">
            <IconSparkles width={18} height={18} color="#fff" />
          </span>
          <div className="app-brand-text">
            <h1>Interactive Booking Agent</h1>
            <span className="app-brand-subtitle">General-purpose, domain-independent agent</span>
          </div>
          {sessionId && activeDomain && <span className="domain-pill">{activeDomain.label}</span>}
        </div>

        <div className="app-header-controls">
          {sessionId && (
            <button type="button" className="icon-btn" onClick={handleNewChat}>
              <IconRefresh width={15} height={15} /> New chat
            </button>
          )}
          <label>
            <span className="sr-only">Voice language</span>
            <select
              className="lang-select"
              value={voiceLang}
              onChange={(event) => setVoiceLang(event.target.value)}
              title="Voice language (mic + spoken replies)"
            >
              {SUPPORTED_VOICE_LANGUAGES.map((option) => (
                <option key={option.code} value={option.code}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {tts.supported && (
            <button
              type="button"
              className="icon-btn"
              onClick={tts.toggleEnabled}
              aria-pressed={tts.enabled}
              title={tts.enabled ? 'Turn off spoken replies' : 'Turn on spoken replies'}
            >
              {tts.enabled ? <IconVolumeOn width={15} height={15} /> : <IconVolumeOff width={15} height={15} />} Voice
            </button>
          )}
        </div>
      </header>

      {loadError && <div className="banner">Could not load use cases: {loadError}</div>}

      <main className="app-main">
        {!sessionId ? (
          <div className="start-screen">
            <div className="start-card">
              <h2>What would you like help with?</h2>
              <p>Pick a use case to start an interactive, multilingual, voice-enabled conversation.</p>
              <DomainPicker
                domains={domains}
                selected={selectedDomain}
                onSelect={setSelectedDomain}
                onStart={handleStart}
                disabled={busy || domains.length === 0}
              />
            </div>
          </div>
        ) : (
          <>
            <ChatPanel
              messages={messages}
              onSend={handleSend}
              disabled={busy}
              thinking={busy}
              voiceLang={voiceLang}
            />
            <StatePanel state={bookingState} />
          </>
        )}
      </main>
    </div>
  )
}
