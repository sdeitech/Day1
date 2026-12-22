import TraceView from "./TraceView.jsx";

const INTENT_LABELS = {
  clinic_appointment: "Clinic appointment",
  florist_order: "Florist order",
  class_booking: "Workshop booking",
  unknown: "Not identified yet",
};

const fmt = (iso) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
      })
    : "";

function describe(b) {
  if (b.type === "clinic_appointment")
    return [`${b.doctor} · ${b.specialty}`, `${fmt(b.start_time)} · ${b.clinic}`, `Patient: ${b.patient_name}`, `Fee: Rs ${b.consultation_fee}`];
  if (b.type === "class_booking")
    return [b.class_name, `${fmt(b.starts_at)} · ${b.seats} seat(s)`, `Name: ${b.customer_name}`, `Total: Rs ${b.total}`];
  return [
    (b.items || []).map((i) => `${i.quantity} × ${i.name}`).join(", "),
    `${b.fulfillment === "delivery" ? "Delivery" : "Pickup"} on ${b.fulfillment_date}`,
    `Name: ${b.customer_name}`,
    `Total: Rs ${b.total}`,
  ];
}

export default function AgentPanel({ agent, traces, busy, onSend }) {
  const { task_state: task, pending_confirmations: pending, bookings } = agent;
  return (
    <aside className="panel" aria-label="Agent state">
      <section className="card">
        <h3>Task</h3>
        <div className={`intent ${task.intent}`}>{INTENT_LABELS[task.intent] || task.intent}</div>
        {task.collected_fields?.length > 0 && (
          <>
            <h4>Collected</h4>
            <ul className="tags ok">{task.collected_fields.map((f) => <li key={f}>{f}</li>)}</ul>
          </>
        )}
        {task.missing_fields?.length > 0 && (
          <>
            <h4>Still needed</h4>
            <ul className="tags missing">{task.missing_fields.map((f) => <li key={f}>{f}</li>)}</ul>
          </>
        )}
        {task.next_step && <p className="muted">Next: {task.next_step}</p>}
      </section>

      {pending.map((p) => (
        <section className="card pending" key={p.id}>
          <h3>Awaiting your confirmation</h3>
          <ul className="details">{describe(p.summary).map((l) => <li key={l}>{l}</li>)}</ul>
          <p className="muted">Held until {fmt(p.expires_at)} · ref {p.id}</p>
          <div className="actions">
            <button onClick={() => onSend("Yes, please confirm this booking.")} disabled={busy}>Confirm</button>
            <button className="ghost" onClick={() => onSend("I'd like to change something before confirming.")} disabled={busy}>Change</button>
          </div>
        </section>
      ))}

      {bookings.length > 0 && (
        <section className="card">
          <h3>Confirmed bookings</h3>
          {bookings.map((b) => (
            <div className="booking" key={b.reference}>
              <div className="ref">
                {b.reference}
                <span className={`badge ${b.verified ? "ok" : "warn"}`}>{b.verified ? "verified" : "unverified"}</span>
              </div>
              <ul className="details">{describe(b.booking).map((l) => <li key={l}>{l}</li>)}</ul>
            </div>
          ))}
        </section>
      )}

      <TraceView traces={traces} />
    </aside>
  );
}
