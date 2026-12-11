import { useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../session.jsx';
import { useCountdown, useFetch } from '../hooks.js';
import { AppointmentList } from '../components/Lists.jsx';
import SignInPrompt from '../components/SignInPrompt.jsx';
import WeekGrid from '../components/WeekGrid.jsx';
import { addDays, dayLong, mondayOf, minutesSeconds, nextBookableDay, reasonLabel, REASONS, timeLabel } from '../lib/format.js';

const FIRST_WEEK = () => mondayOf(nextBookableDay());
const MAX_WEEKS_AHEAD = 8;

function HoldPanel({ hold, reason, busy, onConfirm, onCancel, onExpire }) {
  const left = useCountdown(hold.expiresAt);
  if (left === 0) {
    return (
      <div className="stack">
        <p className="alert" role="alert">The hold on this time ran out.</p>
        <button type="button" className="btn" onClick={onExpire}>Pick a time again</button>
      </div>
    );
  }
  return (
    <div className="stack">
      <p className="eyebrow">Held for you · {minutesSeconds(left)}</p>
      <dl className="summary">
        <div><dt>When</dt><dd>{dayLong(hold.date)}, {timeLabel(hold.time)}</dd></div>
        <div><dt>With</dt><dd>{hold.provider}</dd></div>
        <div><dt>Visit</dt><dd>{reasonLabel(reason)}</dd></div>
      </dl>
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={busy} onClick={onConfirm}>{busy ? 'Booking…' : 'Confirm appointment'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onCancel}>Not this time</button>
      </div>
      <p className="muted small">Nothing is booked until you confirm. Choosing another time releases this one.</p>
    </div>
  );
}

export default function Clinic() {
  const { signedIn, refresh } = useSession();
  const [reason, setReason] = useState('checkup');
  const [providerPick, setProviderPick] = useState('');
  const [weekStart, setWeekStart] = useState(FIRST_WEEK);
  const [mode, setMode] = useState({ kind: 'book' }); // or { kind: 'move', appt }
  const [panel, setPanel] = useState({ stage: 'idle' });
  const [busy, setBusy] = useState(false);

  const providersRes = useFetch('/api/clinic/providers');
  const providers = (providersRes.data?.providers ?? []).filter((p) => p.visitTypes.includes(reason));
  const providerId = providers.some((p) => p.id === providerPick) ? providerPick : providers[0]?.id ?? '';

  const dates = Array.from({ length: 5 }, (_, i) => addDays(weekStart, i));
  const cal = useFetch(`/api/clinic/calendar?dateFrom=${dates[0]}&dateTo=${dates[4]}&providerId=${providerId}`, { enabled: Boolean(providerId) });

  const canGoBack = weekStart > FIRST_WEEK();
  const canGoForward = weekStart < addDays(FIRST_WEEK(), 7 * (MAX_WEEKS_AHEAD - 1));
  const selectedSlotId = panel.stage === 'holding' ? panel.hold.slotId : panel.stage === 'moving' ? panel.slot.slotId : null;

  async function pick(slot, date) {
    if (!signedIn) return setPanel({ stage: 'signin' });
    if (mode.kind === 'move') return setPanel({ stage: 'moving', slot: { ...slot, date }, appt: mode.appt });
    setBusy(true);
    try {
      const hold = await api('/api/clinic/holds', { method: 'POST', body: { slotId: slot.slotId } });
      setPanel({ stage: 'holding', hold });
    } catch (e) {
      setPanel({ stage: 'error', message: e.message });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function confirmBooking() {
    setBusy(true);
    try {
      const out = await api('/api/clinic/appointments', { method: 'POST', body: { holdId: panel.hold.holdId, reasonCode: reason } });
      setPanel({ stage: 'done', title: 'You are booked.', text: `${dayLong(out.date)} at ${timeLabel(out.time)} with ${out.provider}.`, sent: out.confirmationSent });
    } catch (e) {
      setPanel({ stage: 'error', message: e.message });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function confirmMove() {
    setBusy(true);
    try {
      const out = await api(`/api/clinic/appointments/${panel.appt.id}/reschedule`, { method: 'POST', body: { newSlotId: panel.slot.slotId } });
      setPanel({ stage: 'done', title: 'Your appointment is moved.', text: `Now ${dayLong(out.date)} at ${timeLabel(out.time)}.`, sent: out.confirmationSent });
      setMode({ kind: 'book' });
    } catch (e) {
      setPanel({ stage: 'error', message: e.message });
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const startMove = (appt) => { setMode({ kind: 'move', appt }); setPanel({ stage: 'idle' }); };
  const stopMove = () => { setMode({ kind: 'book' }); setPanel({ stage: 'idle' }); };

  return (
    <main className="wrap page theme-clinic">
      <header className="page-head">
        <div>
          <p className="eyebrow">Clinic</p>
          <h1>Book an appointment</h1>
          <p className="muted">Choose a visit and a clinician, then pick a time that is free. Times are held for you for five minutes while you confirm.</p>
        </div>
      </header>

      <div className="clinic-layout">
        <section aria-label="Schedule">
          {mode.kind === 'move' && (
            <div className="banner" role="status">
              Choosing a new time for your appointment on {dayLong(mode.appt.date)} at {timeLabel(mode.appt.time)}.
              <button type="button" className="link" onClick={stopMove}>Never mind</button>
            </div>
          )}

          <div className="controls">
            <fieldset className="field">
              <legend>Type of visit</legend>
              <div className="btn-row">
                {REASONS.map((r) => (
                  <button key={r.code} type="button" className={`chip ${reason === r.code ? 'on' : ''}`} aria-pressed={reason === r.code} onClick={() => setReason(r.code)}>{r.label}</button>
                ))}
              </div>
            </fieldset>
            <fieldset className="field">
              <legend>Clinician</legend>
              <div className="btn-row">
                {providers.map((p) => (
                  <button key={p.id} type="button" className={`chip ${providerId === p.id ? 'on' : ''}`} aria-pressed={providerId === p.id} onClick={() => setProviderPick(p.id)}>{p.name}</button>
                ))}
              </div>
            </fieldset>
          </div>

          <div className="week-nav">
            <button type="button" className="btn ghost small" disabled={!canGoBack} onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week">← Earlier</button>
            <strong>{dayLong(dates[0])} to {dayLong(dates[4])}</strong>
            <button type="button" className="btn ghost small" disabled={!canGoForward} onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="Next week">Later →</button>
          </div>

          {cal.error && <p className="alert" role="alert">{cal.error.message}</p>}
          <WeekGrid dates={dates} days={cal.data?.days} loading={cal.loading || busy} selectedSlotId={selectedSlotId} onPick={pick} />
          <ul className="key" aria-label="Key">
            <li><i className="swatch free" /> Available</li>
            <li><i className="swatch taken" /> Not available</li>
            <li><i className="swatch mine" /> Yours</li>
            <li><i className="swatch picked" /> Chosen</li>
          </ul>
        </section>

        <aside className="side" aria-label="Your booking">
          <section className="panel" aria-live="polite">
            <h2>Your booking</h2>
            {panel.stage === 'idle' && <p className="muted">{mode.kind === 'move' ? 'Pick the new time on the schedule.' : 'Pick a free time on the schedule.'}</p>}
            {panel.stage === 'signin' && <SignInPrompt message="Sign in to book a time." />}
            {panel.stage === 'holding' && <HoldPanel hold={panel.hold} reason={reason} busy={busy} onConfirm={confirmBooking} onCancel={() => setPanel({ stage: 'idle' })} onExpire={() => { setPanel({ stage: 'idle' }); refresh(); }} />}
            {panel.stage === 'moving' && (
              <div className="stack">
                <dl className="summary">
                  <div><dt>From</dt><dd>{dayLong(panel.appt.date)}, {timeLabel(panel.appt.time)}</dd></div>
                  <div><dt>To</dt><dd>{dayLong(panel.slot.date)}, {timeLabel(panel.slot.time)}</dd></div>
                  <div><dt>With</dt><dd>{panel.slot.provider}</dd></div>
                </dl>
                <div className="btn-row">
                  <button type="button" className="btn primary" disabled={busy} onClick={confirmMove}>{busy ? 'Moving…' : 'Confirm the move'}</button>
                  <button type="button" className="btn ghost" disabled={busy} onClick={() => setPanel({ stage: 'idle' })}>Pick another</button>
                </div>
              </div>
            )}
            {panel.stage === 'done' && (
              <div className="stack success" role="status">
                <p className="big">{panel.title}</p>
                <p>{panel.text}</p>
                <p className="muted small">{panel.sent ? 'A confirmation message was sent.' : 'The confirmation message could not be sent.'}</p>
                <button type="button" className="btn" onClick={() => setPanel({ stage: 'idle' })}>Book another</button>
              </div>
            )}
            {panel.stage === 'error' && (
              <div className="stack">
                <p className="alert" role="alert">{panel.message}</p>
                <button type="button" className="btn" onClick={() => setPanel({ stage: 'idle' })}>Pick a time again</button>
              </div>
            )}
          </section>

          <section className="panel">
            <h2>Your appointments</h2>
            <AppointmentList onMove={mode.kind === 'move' ? undefined : startMove} movingId={mode.kind === 'move' ? mode.appt.id : undefined} />
            {mode.kind === 'move' && <button type="button" className="btn ghost small" onClick={stopMove}>Stop moving</button>}
          </section>
        </aside>
      </div>
    </main>
  );
}
