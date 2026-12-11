import type { ActionConfirmation } from "../types";

export function ConfirmationCard({ confirmation }: { confirmation: ActionConfirmation }) {
  const cancelled = confirmation.status === "CANCELLED";
  return (
    <section className={`card confirmation ${cancelled ? "cancelled" : ""}`} aria-label="Confirmation">
      <header className="card-header">
        <span className="card-icon" aria-hidden>{cancelled ? "🗑️" : "✅"}</span>
        <h3>{confirmation.title}</h3>
      </header>
      <p className="reference">
        {confirmation.business === "CLINIC" ? "Reference" : "Order number"}: <strong>{confirmation.reference}</strong>
      </p>
      <dl>
        {confirmation.lines
          .filter((l) => !/^(Reference|Order number)$/.test(l.label))
          .map((l) => (
            <div key={l.label} className="row">
              <dt>{l.label}</dt>
              <dd>{l.value}</dd>
            </div>
          ))}
      </dl>
      {confirmation.isDemo && <p className="notice">Demo record in a local development database. Nothing real was booked or ordered.</p>}
    </section>
  );
}
