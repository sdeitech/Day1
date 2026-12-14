import { useState } from 'react'
import type { Booking } from '../types'
import StatusBadge from './StatusBadge'
import Modal from './Modal'

interface Props {
  bookings: Booking[]
  busy: boolean
  onRefresh: () => void
  onTrack: (booking: Booking) => void
  onCancel: (booking: Booking) => void
  onChangeAddress: (booking: Booking, address: string) => Promise<void>
  onReschedule: (booking: Booking, date: string, slot: string) => Promise<void>
}

function describe(booking: Booking): string {
  const d = booking.details ?? {}
  if (booking.domain === 'flower') {
    return `${d.quantity} × ${d.product_name}`
  }
  return `${d.doctor_name} — ${d.specialization}`
}

export default function BookingsPanel({
  bookings, busy, onRefresh, onTrack, onCancel, onChangeAddress, onReschedule,
}: Props) {
  const [addressFor, setAddressFor] = useState<Booking | null>(null)
  const [rescheduleFor, setRescheduleFor] = useState<Booking | null>(null)
  const [address, setAddress] = useState('')
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState('')
  const [working, setWorking] = useState(false)

  const closed = (b: Booking) => b.status === 'cancelled' || b.status === 'failed'

  return (
    <section className="panel" aria-label="My bookings">
      <div className="panel-head">
        <h2>My bookings</h2>
        <span className="count" data-testid="booking-count">{bookings.length}</span>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={busy}>
          Refresh
        </button>
      </div>

      <div className="bookings" data-testid="bookings-list">
        {bookings.length === 0 && (
          <p className="empty">
            No bookings yet. Ask the assistant for flowers or a doctor appointment.
          </p>
        )}

        {bookings.map((booking) => (
          <article className="booking" key={booking.id} data-testid={`booking-${booking.reference}`}>
            <div className="top">
              <span className="ref">{booking.reference}</span>
              <StatusBadge status={booking.status} />
            </div>
            <h3>{describe(booking)}</h3>
            <div className="meta">
              {booking.domain === 'flower' ? (
                <>
                  <span>For {booking.details?.recipient_name} on {booking.details?.delivery_date}</span>
                  <span>{booking.details?.delivery_address}</span>
                </>
              ) : (
                <>
                  <span>{booking.details?.appointment_date} at {booking.details?.slot_time}</span>
                  <span>{booking.details?.clinic}, {booking.details?.city}</span>
                </>
              )}
              {booking.provider_ref && <span>Provider ref: {booking.provider_ref}</span>}
            </div>
            <div className="amount">
              {booking.currency} {Number(booking.total_amount).toFixed(2)}
            </div>

            {booking.needs_attention_reason && (
              <div className="attention" role="status">{booking.needs_attention_reason}</div>
            )}

            <div className="actions">
              <button type="button" className="btn btn-sm" onClick={() => onTrack(booking)} disabled={busy}>
                Track
              </button>
              {booking.domain === 'flower' && !closed(booking) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => {
                    setAddress(String(booking.details?.delivery_address ?? ''))
                    setAddressFor(booking)
                  }}
                >
                  Change address
                </button>
              )}
              {booking.domain === 'doctor' && !closed(booking) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => {
                    setDate(String(booking.details?.appointment_date ?? ''))
                    setSlot(String(booking.details?.slot_time ?? ''))
                    setRescheduleFor(booking)
                  }}
                >
                  Reschedule
                </button>
              )}
              {!closed(booking) && (
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => onCancel(booking)}
                  disabled={busy}
                >
                  Cancel
                </button>
              )}
            </div>
          </article>
        ))}
      </div>

      {addressFor && (
        <Modal
          title={`Change delivery address — ${addressFor.reference}`}
          confirmLabel="Update address"
          busy={working}
          onClose={() => setAddressFor(null)}
          onConfirm={async () => {
            setWorking(true)
            try {
              await onChangeAddress(addressFor, address)
              setAddressFor(null)
            } finally {
              setWorking(false)
            }
          }}
        >
          <label htmlFor="new-address">New delivery address</label>
          <textarea
            id="new-address"
            rows={3}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </Modal>
      )}

      {rescheduleFor && (
        <Modal
          title={`Reschedule — ${rescheduleFor.reference}`}
          confirmLabel="Move appointment"
          busy={working}
          onClose={() => setRescheduleFor(null)}
          onConfirm={async () => {
            setWorking(true)
            try {
              await onReschedule(rescheduleFor, date, slot)
              setRescheduleFor(null)
            } finally {
              setWorking(false)
            }
          }}
        >
          <label htmlFor="new-date">New date</label>
          <input id="new-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <label htmlFor="new-slot">New slot (HH:MM)</label>
          <input
            id="new-slot"
            type="text"
            placeholder="10:30"
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
          />
        </Modal>
      )}
    </section>
  )
}
