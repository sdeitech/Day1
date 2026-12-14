import { useState, type FormEvent } from 'react'
import { api, setSession } from '../api'
import type { LoginResponse } from '../types'

interface Props {
  onLoggedIn: (session: LoginResponse) => void
}

/** Development-only login: any display name is accepted, no password. */
export default function Login({ onLoggedIn }: Props) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (trimmed.length < 2) {
      setError('Please enter at least 2 characters.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const session = await api.login(trimmed)
      setSession(session.token, session.user)
      onLoggedIn(session)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit} aria-label="Login form">
        <div className="brand-mark" aria-hidden="true">BA</div>
        <h1>Booking Agent</h1>
        <p className="sub">
          Flowers and doctor appointments in one chat. This is a TEST SYSTEM — every provider,
          price and payment is simulated.
        </p>

        <label htmlFor="display-name">Display name</label>
        <input
          id="display-name"
          name="display_name"
          autoComplete="off"
          placeholder="e.g. Yamini"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
        />

        {error && <div className="form-error" role="alert">{error}</div>}

        <button
          type="submit"
          className="btn btn-primary btn-block"
          style={{ marginTop: 16 }}
          disabled={busy}
        >
          {busy ? 'Signing in…' : 'Continue'}
        </button>

        <div className="notice">
          <strong>Development authentication.</strong> Any name works and no password is stored.
          Do not put real personal data here.
        </div>
      </form>
    </div>
  )
}
