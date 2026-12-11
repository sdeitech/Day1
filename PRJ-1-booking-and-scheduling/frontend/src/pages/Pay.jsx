import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { dayLong, money } from '../lib/format.js';

// Stands in for the payment provider's own hosted page, which is where a real customer pays. It asks for no card
// details at all: in a real shop those are typed on the provider's page and never reach this app or the assistant.
export default function Pay({ paymentRef: ref }) {
  const [state, setState] = useState({ stage: 'loading' });

  useEffect(() => {
    let live = true;
    api(`/dev/payment/${encodeURIComponent(ref)}`, { token: '' })
      .then((p) => live && setState({ stage: p.status === 'paid' ? 'paid' : 'ready', p }))
      .catch((e) => live && setState({ stage: e.status === 404 ? 'missing' : 'error' }));
    return () => { live = false; };
  }, [ref]);

  async function pay() {
    setState((s) => ({ ...s, stage: 'working' }));
    try {
      await api('/dev/pay', { method: 'POST', body: { paymentRef: ref }, token: '' });
      setState((s) => ({ ...s, stage: 'paid' }));
    } catch {
      setState((s) => ({ ...s, stage: 'error' }));
    }
  }

  const { stage, p } = state;
  return (
    <main className="pay-page">
      <section className="pay-card" aria-labelledby="pay-title">
        <p className="eyebrow">Secure payment</p>
        <h1 id="pay-title">Maple Street Flowers</h1>
        {stage === 'loading' && <p className="muted">Loading your payment…</p>}
        {stage === 'missing' && <p role="alert">We could not find that payment. Please go back to the chat and ask for a new link.</p>}
        {stage === 'error' && <p role="alert">Something went wrong. Please try again in a moment.</p>}
        {p && (
          <dl className="pay-lines">
            <div><dt>Order</dt><dd>{p.item}</dd></div>
            <div><dt>Delivery</dt><dd>{dayLong(p.date)}</dd></div>
            <div className="total"><dt>Total</dt><dd>{money(p.totalCents)}</dd></div>
          </dl>
        )}
        {(stage === 'ready' || stage === 'working' || (stage === 'error' && p)) && (
          <button type="button" className="btn primary big" disabled={stage === 'working'} onClick={pay}>{stage === 'working' ? 'Paying…' : `Pay ${money(p.totalCents)}`}</button>
        )}
        {stage === 'paid' && (
          <div className="pay-done" role="status">
            <p><strong>Payment received. Thank you.</strong></p>
            <p>You can close this page and tell the assistant that you have paid. It will place your order.</p>
          </div>
        )}
        <p className="muted small">Test payment page. No card details are asked for and nothing is really charged.</p>
      </section>
    </main>
  );
}
