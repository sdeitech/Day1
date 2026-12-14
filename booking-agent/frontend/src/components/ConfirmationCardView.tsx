import { useState } from 'react'
import type { ConfirmationCard } from '../types'

interface Props {
  card: ConfirmationCard
  onConfirm: (card: ConfirmationCard) => Promise<void>
  disabled?: boolean
}

/**
 * The only place a booking can be approved from.
 *
 * Pressing Confirm sends the card's cryptographic hash plus a fresh
 * Idempotency-Key. Typing "yes" in the chat does nothing.
 */
export default function ConfirmationCardView({ card, onConfirm, disabled }: Props) {
  const [busy, setBusy] = useState(false)

  async function handleConfirm() {
    setBusy(true)
    try {
      await onConfirm(card)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="confirm-card" data-testid="confirmation-card">
      <header>
        <h4>{card.title}</h4>
        <span className="ref">{card.reference}</span>
      </header>
      <ul>
        {card.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="total">
        <span>Total payable (simulated)</span>
        <span data-testid="card-total">
          {card.currency} {Number(card.total_amount).toFixed(2)}
        </span>
      </div>
      <div className="hash" title="Ties this approval to these exact details">
        hash: {card.confirmation_hash.slice(0, 24)}…
      </div>
      <p className="confirm-note">
        Nothing is booked yet. The booking is placed only when you press Confirm.
      </p>
      <footer>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleConfirm}
          disabled={busy || disabled}
          data-testid="confirm-button"
        >
          {busy ? 'Placing booking…' : 'Confirm booking'}
        </button>
      </footer>
    </div>
  )
}
