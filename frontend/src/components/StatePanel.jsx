import { IconClipboard } from '../icons.jsx'

const STATUS_TONE = {
  available: 'ok',
  confirmed: 'ok',
  approved: 'ok',
  unavailable: 'danger',
  failed: 'danger',
  rejected: 'danger',
  awaiting: 'warn',
}

function Badge({ value, placeholder }) {
  if (!value) {
    return <span className="status-badge">{placeholder}</span>
  }
  const tone = STATUS_TONE[value] ?? 'warn'
  return <span className={`status-badge ${tone}`}>{value}</span>
}

export default function StatePanel({ state }) {
  if (!state) {
    return (
      <aside className="state-panel">
        <h2><IconClipboard width={16} height={16} /> Task state</h2>
        <p className="state-hint">
          This mirrors the agent's structured state, not the model's free text — start a
          conversation to see it fill in live.
        </p>
        <div className="state-empty">No active session yet</div>
      </aside>
    )
  }

  const slotEntries = Object.entries(state.slots)

  return (
    <aside className="state-panel">
      <h2><IconClipboard width={16} height={16} /> Task state</h2>
      <p className="state-hint">
        Live, verified state — not the model's prose. Useful for watching missing-field
        detection, availability checks, and the approval guardrail work in real time.
      </p>

      <div className="state-group">
        <p className="state-group-title">Collected</p>
        <div className="slot-list">
          {slotEntries.length === 0 && <span className="slot-chip">(nothing yet)</span>}
          {slotEntries.map(([key, value]) => (
            <span className="slot-chip" key={key}>
              <b>{key}</b>
              {value}
            </span>
          ))}
        </div>
      </div>

      {state.missing_fields.length > 0 && (
        <div className="state-group">
          <p className="state-group-title">Still needed</p>
          <div className="slot-list">
            {state.missing_fields.map((field) => (
              <span className="slot-chip missing" key={field}>
                {field}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="state-group">
        <p className="state-group-title">Status</p>
        <div className="status-rows">
          <div className="status-row">
            <span className="status-row-label">Availability</span>
            <Badge value={state.availability_status} placeholder="not checked" />
          </div>
          <div className="status-row">
            <span className="status-row-label">Approval</span>
            <Badge value={state.confirmation_status} placeholder="awaiting" />
          </div>
          <div className="status-row">
            <span className="status-row-label">Execution</span>
            <Badge value={state.booking_status} placeholder="not yet" />
          </div>
        </div>
      </div>

      {state.booking_reference && (
        <div className="state-group">
          <p className="state-group-title">Reference</p>
          <div className="reference-value">{state.booking_reference}</div>
        </div>
      )}
    </aside>
  )
}
