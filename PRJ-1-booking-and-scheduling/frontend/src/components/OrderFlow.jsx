import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { useCountdown, useFetch } from '../hooks.js';
import { addDays, dayLabel, dayLong, dayNumber, dayShort, minutesSeconds, money, todayISO, weekday } from '../lib/format.js';
import { lookOf } from '../lib/products.js';
import SignInPrompt from './SignInPrompt.jsx';

const FIELD_FOR = {
  OUT_OF_AREA: 'postcode',
  BAD_ADDRESS: 'address',
  DATE_TOO_SOON: 'date',
  DATE_TOO_FAR: 'date',
  NO_SUNDAY_DELIVERY: 'date',
  OUT_OF_STOCK: 'quantity',
};

const STEPS = [['details', 'Details'], ['review', 'Review'], ['pay', 'Pay'], ['done', 'Done']];

// The next three weeks as buttons. Sundays and today are off, the same rules the server applies.
function dateChoices() {
  const start = todayISO();
  return Array.from({ length: 21 }, (_, i) => addDays(start, i + 1));
}

export default function OrderFlow({ product, onClose }) {
  const { signedIn, refresh } = useSession();
  const look = lookOf(product.id);
  const [step, setStep] = useState('details');
  const [form, setForm] = useState({ quantity: 1, date: '', window: 'morning', address: '', postcode: '' });
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState(null);
  const [payment, setPayment] = useState(null);
  const [order, setOrder] = useState(null);
  const closeRef = useRef(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(patch).map((k) => [k, undefined])) })); };
  const stock = useFetch(form.date ? `/api/shop/stock?productId=${product.id}&date=${form.date}` : null, { enabled: Boolean(form.date) });
  const secondsLeft = useCountdown(quote?.expiresAt);

  function validate() {
    const e = {};
    if (!form.date) e.date = 'Choose a delivery day.';
    if (form.address.trim().length < 5 || !/\d/.test(form.address)) e.address = 'Enter the street number and street name.';
    if (!/^\d{5}$/.test(form.postcode)) e.postcode = 'Enter a 5-digit zip code.';
    return e;
  }

  function explain(err) {
    const field = FIELD_FOR[err.code];
    // The screen says "zip code", so its own wording wins over the server's "postcode".
    if (err.code === 'OUT_OF_AREA') setErrors({ postcode: 'We do not deliver to that zip code. We deliver to zip codes starting 60 and 61.' });
    else if (field) setErrors({ [field]: err.message });
    else if (err.code === 'bad_request') setErrors({ address: 'Please check the address and zip code.' });
    else setProblem({ code: err.code, message: err.message });
  }

  async function getQuote(ev) {
    ev.preventDefault();
    setProblem(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const q = await api('/api/shop/quotes', { method: 'POST', body: { productId: product.id, quantity: Number(form.quantity), postcode: form.postcode, address: form.address.trim(), date: form.date, window: form.window } });
      setQuote(q);
      setStep('review');
    } catch (err) { explain(err); } finally { setBusy(false); }
  }

  async function startPayment() {
    setProblem(null);
    setBusy(true);
    try {
      setPayment(await api('/api/shop/payments', { method: 'POST', body: { quoteId: quote.quoteId } }));
      setStep('pay');
    } catch (err) { setProblem({ code: err.code, message: err.message }); } finally { setBusy(false); }
  }

  async function payAndPlace() {
    setProblem(null);
    setBusy(true);
    try {
      await api('/dev/pay', { method: 'POST', body: { paymentRef: payment.paymentRef } });
      setOrder(await api('/api/shop/orders', { method: 'POST', body: { quoteId: quote.quoteId, paymentRef: payment.paymentRef } }));
      setStep('done');
      refresh();
    } catch (err) { setProblem({ code: err.code, message: err.message }); } finally { setBusy(false); }
  }

  const index = STEPS.findIndex(([k]) => k === step);
  const expired = quote && secondsLeft === 0 && step !== 'done';

  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer theme-shop" role="dialog" aria-modal="true" aria-labelledby="order-title">
        <header className="drawer-head">
          <span className="drawer-art" style={{ background: look.tint }} aria-hidden="true">{look.emoji}</span>
          <div>
            <h2 id="order-title">{product.name}</h2>
            <p className="muted">{money(product.priceCents)} each, plus delivery</p>
          </div>
          <button ref={closeRef} type="button" className="btn ghost small" onClick={onClose} aria-label="Close order panel">Close</button>
        </header>

        <ol className="stepper" aria-label="Progress">
          {STEPS.map(([k, label], i) => (
            <li key={k} className={i < index ? 'done' : i === index ? 'now' : ''} aria-current={i === index ? 'step' : undefined}>{label}</li>
          ))}
        </ol>

        {problem && (
          <div className="alert" role="alert">
            <p>{problem.message}</p>
            {problem.code === 'signin' && <SignInPrompt />}
          </div>
        )}

        {step === 'details' && (
          <form onSubmit={getQuote} className="stack" noValidate>
            {!signedIn && <SignInPrompt message="Sign in to order." />}
            <label className="field">
              <span>How many</span>
              <select value={form.quantity} onChange={(e) => set({ quantity: e.target.value })} aria-invalid={Boolean(errors.quantity)}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              {errors.quantity && <small className="error">{errors.quantity}</small>}
            </label>

            <fieldset className="field">
              <legend>Delivery day</legend>
              <div className="date-strip">
                {dateChoices().map((d) => {
                  const off = weekday(d) === 0;
                  return (
                    <button key={d} type="button" className={`day-chip ${form.date === d ? 'on' : ''}`} disabled={off} aria-pressed={form.date === d} aria-label={`${dayLong(d)}${off ? ', no delivery on Sundays' : ''}`} onClick={() => set({ date: d })}>
                      <span>{dayShort(d)}</span><strong>{dayNumber(d)}</strong>
                    </button>
                  );
                })}
              </div>
              {errors.date && <small className="error">{errors.date}</small>}
              {form.date && stock.data && <small className="muted">{stock.data.inStock > 0 ? `${stock.data.inStock} available for ${dayLabel(form.date)}.` : 'None left for that day. Pick another.'}</small>}
            </fieldset>

            <fieldset className="field">
              <legend>Delivery window</legend>
              <div className="btn-row">
                {['morning', 'afternoon'].map((w) => (
                  <label key={w} className={`radio ${form.window === w ? 'on' : ''}`}>
                    <input type="radio" name="window" value={w} checked={form.window === w} onChange={() => set({ window: w })} />
                    {w[0].toUpperCase() + w.slice(1)}
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="field">
              <span>Street address</span>
              <input value={form.address} onChange={(e) => set({ address: e.target.value })} placeholder="12 Example Street" autoComplete="street-address" aria-invalid={Boolean(errors.address)} aria-describedby={errors.address ? 'e-address' : undefined} />
              {errors.address && <small id="e-address" className="error">{errors.address}</small>}
            </label>
            <label className="field narrow">
              <span>Zip code</span>
              <input value={form.postcode} onChange={(e) => set({ postcode: e.target.value.replace(/\D/g, '').slice(0, 5) })} inputMode="numeric" placeholder="60601" autoComplete="postal-code" aria-invalid={Boolean(errors.postcode)} aria-describedby={errors.postcode ? 'e-zip' : undefined} />
              {errors.postcode && <small id="e-zip" className="error">{errors.postcode}</small>}
              <small className="muted">We deliver to zip codes starting 60 and 61.</small>
            </label>

            <button type="submit" className="btn primary" disabled={busy || !signedIn || stock.data?.inStock === 0}>{busy ? 'Working out the price…' : 'See the total'}</button>
          </form>
        )}

        {step === 'review' && quote && (
          <div className="stack">
            <dl className="summary">
              <div><dt>{form.quantity} × {product.name}</dt><dd>{money(quote.itemsCents)}</dd></div>
              <div><dt>Delivery</dt><dd>{money(quote.deliveryCents)}</dd></div>
              <div className="total"><dt>Total</dt><dd>{money(quote.totalCents)}</dd></div>
            </dl>
            <p>Delivered {dayLong(form.date)}, {form.window}, to {form.address}, {form.postcode}.</p>
            {expired
              ? <p className="alert" role="alert">This price expired. <button type="button" className="link" onClick={() => setStep('details')}>Get a new total</button>.</p>
              : <p className="muted small">The price is held for {minutesSeconds(secondsLeft)}.</p>}
            <div className="btn-row">
              <button type="button" className="btn primary" disabled={busy || expired} onClick={startPayment}>{busy ? 'One moment…' : 'Continue to payment'}</button>
              <button type="button" className="btn ghost" onClick={() => setStep('details')}>Change details</button>
            </div>
          </div>
        )}

        {step === 'pay' && payment && (
          <div className="stack">
            <div className="pay-box">
              <p><strong>Secure payment page</strong></p>
              <p className="muted small">In a real shop you would be sent to the payment provider's own page. Card details never come to this site, and the assistant never sees them.</p>
              <code className="small">{payment.paymentUrl}</code>
              <button type="button" className="btn primary" disabled={busy} onClick={payAndPlace}>{busy ? 'Placing your order…' : `Simulate paying ${money(quote.totalCents)}`}</button>
            </div>
            <p className="muted small">This button stands in for the payment page, because this demo has no real payments.</p>
          </div>
        )}

        {step === 'done' && order && (
          <div className="stack success" role="status">
            <p className="big">Your order is placed.</p>
            <p>{form.quantity} × {product.name}, delivered {dayLong(order.date)} ({order.window}). Total {money(order.totalCents)}.</p>
            <p className="muted small">Order {order.orderId}. {order.confirmationSent ? 'A confirmation message was sent.' : 'The confirmation message could not be sent.'}</p>
            <div className="btn-row">
              <Link to="/bookings" className="btn" onClick={onClose}>See my bookings</Link>
              <button type="button" className="btn ghost" onClick={onClose}>Keep shopping</button>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
