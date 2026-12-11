import { useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { useFetch } from '../hooks.js';
import { clock, dayLabel, MESSAGE_LABEL, money, reasonLabel, timeLabel } from '../lib/format.js';
import { lookOf } from '../lib/products.js';
import SignInPrompt from './SignInPrompt.jsx';

// "Cancel" asks once more in place, so a stray click never cancels anything.
function CancelButton({ label = 'Cancel', onConfirm }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button type="button" className="btn ghost small" onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="btn-row" role="group" aria-label="Are you sure?">
      <button type="button" className="btn danger small" disabled={busy} onClick={async () => { setBusy(true); await onConfirm(); setBusy(false); setAsking(false); }}>Yes, cancel</button>
      <button type="button" className="btn ghost small" disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
    </span>
  );
}

function Problem({ error }) {
  return error ? <p className="alert" role="alert">{error}</p> : null;
}

export function AppointmentList({ onMove, movingId }) {
  const { signedIn, refresh } = useSession();
  const { data, error, loading } = useFetch('/api/clinic/appointments', { enabled: signedIn });
  const [problem, setProblem] = useState('');

  if (!signedIn) return <SignInPrompt message="Sign in to see your appointments." />;
  const items = data?.appointments ?? [];

  async function cancel(id) {
    setProblem('');
    try { await api(`/api/clinic/appointments/${id}`, { method: 'DELETE' }); refresh(); } catch (e) { setProblem(e.message); }
  }

  return (
    <div>
      <Problem error={problem || (error && error.message)} />
      {!items.length && !loading && <p className="muted">No upcoming appointments.</p>}
      <ul className="list">
        {items.map((a) => (
          <li key={a.id} className={`item ${movingId === a.id ? 'active' : ''}`}>
            <div>
              <strong>{dayLabel(a.date)} at {timeLabel(a.time)}</strong>
              <div className="muted small">{a.provider} · {reasonLabel(a.reason)}</div>
            </div>
            <div className="btn-row">
              {onMove && <button type="button" className="btn ghost small" onClick={() => onMove(a)} aria-pressed={movingId === a.id}>{movingId === a.id ? 'Choosing…' : 'Move'}</button>}
              <CancelButton onConfirm={() => cancel(a.id)} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OrderList() {
  const { signedIn, refresh } = useSession();
  const { data, error, loading } = useFetch('/api/shop/orders', { enabled: signedIn });
  const [problem, setProblem] = useState('');

  if (!signedIn) return <SignInPrompt message="Sign in to see your orders." />;
  const items = data?.orders ?? [];

  async function cancel(id) {
    setProblem('');
    try { await api(`/api/shop/orders/${id}`, { method: 'DELETE' }); refresh(); } catch (e) { setProblem(e.message); }
  }

  return (
    <div>
      <Problem error={problem || (error && error.message)} />
      {!items.length && !loading && <p className="muted">No open orders.</p>}
      <ul className="list">
        {items.map((o) => (
          <li key={o.id} className="item">
            <div className="item-main">
              <span className="mini-art" aria-hidden="true">{lookOf(o.productId).emoji}</span>
              <div>
                <strong>{o.quantity} × {o.item}</strong>
                <div className="muted small">Delivery {dayLabel(o.date)}, {o.window} · {money(o.totalCents)}</div>
              </div>
            </div>
            {o.canCancel ? <CancelButton onConfirm={() => cancel(o.id)} /> : <span className="muted small">Too late to cancel</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MessageList() {
  const { signedIn } = useSession();
  const { data } = useFetch('/api/inbox', { enabled: signedIn });
  if (!signedIn) return <SignInPrompt message="Sign in to see your messages." />;
  const items = [...(data?.messages ?? [])].reverse();
  if (!items.length) return <p className="muted">Nothing sent yet. Confirmations appear here. Nothing is really emailed from this demo.</p>;
  return (
    <ul className="list">
      {items.map((m) => (
        <li key={`${m.templateId}:${m.refId}:${m.at}`} className="item">
          <span>{MESSAGE_LABEL[m.templateId] ?? m.templateId}</span>
          <span className="muted small">{clock(m.at)}</span>
        </li>
      ))}
    </ul>
  );
}
