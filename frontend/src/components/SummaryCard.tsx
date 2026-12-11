import type { ActionSummary } from "../types";

interface Props {
  summary: ActionSummary;
  active: boolean;
  busy: boolean;
  onConfirm: () => void;
  onDiscard: () => void;
}

export function SummaryCard({ summary, active, busy, onConfirm, onDiscard }: Props) {
  return (
    <section className={`card summary ${summary.business.toLowerCase()} ${active ? "" : "inactive"}`} aria-label="Booking summary">
      <header className="card-header">
        <span className="card-icon" aria-hidden>{summary.business === "CLINIC" ? "🩺" : "💐"}</span>
        <h3>{summary.title}</h3>
      </header>
      {summary.items && summary.items.length > 0 && (
        <table className="items">
          <tbody>
            {summary.items.map((i) => (
              <tr key={i.name}>
                <td>{i.quantity} × {i.name}</td>
                <td className="muted">{i.unitPrice} each</td>
                <td className="num">{i.lineTotal}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl>
        {summary.lines.map((l) => (
          <div key={l.label} className="row">
            <dt>{l.label}</dt>
            <dd>{l.value}</dd>
          </div>
        ))}
        {summary.totals?.map((t) => (
          <div key={t.label} className={`row total ${t.label === "Total" ? "grand" : ""}`}>
            <dt>{t.label}</dt>
            <dd>{t.value}</dd>
          </div>
        ))}
      </dl>
      {summary.notice && <p className="notice">{summary.notice}</p>}
      {active ? (
        <div className="actions">
          <button className="btn primary" onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : "Confirm"}
          </button>
          <button className="btn ghost" onClick={onDiscard} disabled={busy}>
            Cancel
          </button>
        </div>
      ) : (
        <p className="muted small">This summary is no longer awaiting confirmation.</p>
      )}
    </section>
  );
}
