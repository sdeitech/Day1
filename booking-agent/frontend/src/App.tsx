import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api, clearSession, getStoredUser, getToken, newIdempotencyKey } from './api'
import BookingsPanel from './components/BookingsPanel'
import ChatPanel from './components/ChatPanel'
import Login from './components/Login'
import ModeIndicator from './components/ModeIndicator'
import TestTools from './components/TestTools'
import type {
  AiMode, Booking, ChatMessage, ChatOption, ConfirmationCard, LoginResponse, User,
} from './types'

let messageSeq = 0
const nextId = () => `m${++messageSeq}-${Date.now()}`

const WELCOME =
  "Hi! I'm your booking assistant. I can arrange flower deliveries and doctor appointments. " +
  'Everything here is a TEST SYSTEM simulation — nothing is really booked, delivered or charged.\n\n' +
  'Try: "Send 12 red roses to Priya tomorrow" or "Book a cardiologist next Monday in Bengaluru".'

export default function App() {
  const [user, setUser] = useState<User | null>(() => getStoredUser<User>())
  const [authed, setAuthed] = useState<boolean>(() => !!getToken())
  const [mode, setMode] = useState<AiMode>('offline')
  const [conversationId, setConversationId] = useState<number | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [busy, setBusy] = useState(false)

  // One idempotency key per (booking, hash) so a double-click replays safely.
  const idempotencyKeys = useRef<Map<string, string>>(new Map())

  const pushMessage = useCallback((message: ChatMessage) => {
    setMessages((prev) => [...prev, message])
  }, [])

  const pushSystem = useCallback((content: string) => {
    pushMessage({ id: nextId(), role: 'system', content })
  }, [pushMessage])

  const refreshBookings = useCallback(async () => {
    if (!getToken()) return
    try {
      setBookings(await api.listBookings())
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout()
    }
  }, [])

  useEffect(() => {
    if (!authed) return
    setMessages((prev) => (prev.length ? prev : [{ id: nextId(), role: 'assistant', content: WELCOME }]))
    refreshBookings()
  }, [authed, refreshBookings])

  function logout() {
    clearSession()
    idempotencyKeys.current.clear()
    setAuthed(false)
    setUser(null)
    setMessages([])
    setBookings([])
    setConversationId(null)
  }

  function onLoggedIn(session: LoginResponse) {
    setUser(session.user)
    setMode(session.ai_mode)
    setAuthed(true)
  }

  const sendMessage = useCallback(async (text: string) => {
    const pendingId = nextId()
    setMessages((prev) => [
      ...prev,
      { id: nextId(), role: 'user', content: text },
      { id: pendingId, role: 'assistant', content: '', pending: true },
    ])
    setBusy(true)
    try {
      const response = await api.sendMessage(text, conversationId)
      setConversationId(response.conversation_id)
      setMode(response.ai_mode)
      setMessages((prev) =>
        prev.map((m) =>
          m.id === pendingId
            ? {
                id: pendingId,
                role: 'assistant',
                content: response.reply,
                card: response.confirmation_card ?? null,
                options: response.options,
                mode: response.ai_mode,
              }
            : m,
        ),
      )
      if (response.fallback_notice) pushSystem(response.fallback_notice)
      await refreshBookings()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed'
      setMessages((prev) =>
        prev.map((m) =>
          m.id === pendingId
            ? { id: pendingId, role: 'assistant', content: `Sorry — ${message}` }
            : m,
        ),
      )
      if (err instanceof ApiError && err.status === 401) logout()
    } finally {
      setBusy(false)
    }
  }, [conversationId, pushSystem, refreshBookings])

  const onOption = useCallback((option: ChatOption) => {
    sendMessage(option.value)
  }, [sendMessage])

  /** Confirm a booking — the only path that places one. */
  const onConfirm = useCallback(async (card: ConfirmationCard) => {
    const keyId = `${card.booking_id}:${card.confirmation_hash}`
    let key = idempotencyKeys.current.get(keyId)
    if (!key) {
      key = newIdempotencyKey()
      idempotencyKeys.current.set(keyId, key)
    }
    setBusy(true)
    try {
      const booking = await api.confirmBooking(card.booking_id, card.confirmation_hash, key)
      if (booking.status === 'confirmed') {
        pushSystem(
          `${booking.reference} is confirmed with TEST PROVIDER ` +
          `(provider reference ${booking.provider_ref}). Verified against the provider record.`,
        )
      } else if (booking.status === 'needs_attention') {
        pushSystem(
          `${booking.reference} could not be verified yet: ` +
          `${booking.needs_attention_reason ?? 'unknown provider state'} ` +
          'It is queued for reconciliation — no duplicate booking will be created.',
        )
      } else {
        pushSystem(`${booking.reference} is now ${booking.status.replace(/_/g, ' ')}.`)
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'price_changed') {
        idempotencyKeys.current.delete(keyId)
        pushSystem(`${err.message} A fresh confirmation card is below — please review it.`)
        try {
          const fresh = await api.getCard(card.booking_id)
          pushMessage({
            id: nextId(),
            role: 'assistant',
            content: 'The price changed, so I need a new confirmation for the updated total.',
            card: fresh,
          })
        } catch {
          pushSystem('Could not load the updated card. Please refresh your bookings.')
        }
      } else if (err instanceof ApiError && err.code === 'confirmation_hash_mismatch') {
        idempotencyKeys.current.delete(keyId)
        pushSystem(`${err.message}`)
      } else {
        pushSystem(err instanceof Error ? err.message : 'Confirmation failed')
      }
    } finally {
      setBusy(false)
      await refreshBookings()
    }
  }, [pushMessage, pushSystem, refreshBookings])

  const onTrack = useCallback(async (booking: Booking) => {
    setBusy(true)
    try {
      const detail = await api.trackBooking(booking.id)
      const trail = (detail.events ?? [])
        .slice(-6)
        .map((e) => `• ${e.event_type.replace(/_/g, ' ')}`)
        .join('\n')
      pushSystem(
        `${detail.reference} — status ${detail.status.replace(/_/g, ' ')}` +
        `${detail.provider_ref ? `, provider ref ${detail.provider_ref}` : ''}.\n${trail}`,
      )
    } catch (err) {
      pushSystem(err instanceof Error ? err.message : 'Could not track that booking')
    } finally {
      setBusy(false)
    }
  }, [pushSystem])

  const onCancel = useCallback(async (booking: Booking) => {
    setBusy(true)
    try {
      const updated = await api.cancelBooking(booking.id, 'cancelled from My Bookings')
      pushSystem(`${updated.reference} is ${updated.status.replace(/_/g, ' ')}. Nothing was charged.`)
    } catch (err) {
      pushSystem(
        err instanceof Error
          ? `Cancellation failed: ${err.message} The booking is unchanged.`
          : 'Cancellation failed',
      )
    } finally {
      setBusy(false)
      await refreshBookings()
    }
  }, [pushSystem, refreshBookings])

  const onChangeAddress = useCallback(async (booking: Booking, address: string) => {
    try {
      const updated = await api.changeAddress(booking.id, address)
      pushSystem(`${updated.reference} will now be delivered to: ${updated.details.delivery_address}`)
    } catch (err) {
      pushSystem(err instanceof Error ? `Address change failed: ${err.message}` : 'Address change failed')
    } finally {
      await refreshBookings()
    }
  }, [pushSystem, refreshBookings])

  const onReschedule = useCallback(async (booking: Booking, date: string, slot: string) => {
    try {
      const updated = await api.reschedule(booking.id, date, slot)
      pushSystem(
        `${updated.reference} moved to ${updated.details.appointment_date} at ${updated.details.slot_time}.`,
      )
    } catch (err) {
      pushSystem(err instanceof Error ? `Reschedule failed: ${err.message}` : 'Reschedule failed')
    } finally {
      await refreshBookings()
    }
  }, [pushSystem, refreshBookings])

  if (!authed) {
    return (
      <>
        <div className="test-banner">Test system — mock providers, no real bookings or payments</div>
        <Login onLoggedIn={onLoggedIn} />
      </>
    )
  }

  return (
    <div className="app">
      <div className="test-banner">
        Test system — all providers are mocks labelled “TEST PROVIDER”. Nothing is really booked or charged.
      </div>

      <header className="app-header">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">BA</div>
          <div>
            <h1>Multi-Domain Booking Agent</h1>
            <p>Flowers &amp; doctor appointments</p>
          </div>
        </div>
        <div className="header-spacer" />
        <ModeIndicator mode={mode} />
        <span className="user-chip">
          <span className="avatar" aria-hidden="true">
            {(user?.display_name ?? '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="name">{user?.display_name}</span>
        </span>
        <button type="button" className="btn btn-sm" onClick={logout}>Sign out</button>
      </header>

      <main className="layout">
        <ChatPanel
          messages={messages}
          busy={busy}
          onSend={sendMessage}
          onOption={onOption}
          onConfirm={onConfirm}
        />
        <div className="sidebar">
          <BookingsPanel
            bookings={bookings}
            busy={busy}
            onRefresh={refreshBookings}
            onTrack={onTrack}
            onCancel={onCancel}
            onChangeAddress={onChangeAddress}
            onReschedule={onReschedule}
          />
          <TestTools onNotice={pushSystem} onReconciled={refreshBookings} />
        </div>
      </main>
    </div>
  )
}
