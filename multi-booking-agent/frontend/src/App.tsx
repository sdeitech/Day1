import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, Booking, clearSession, Fault, getToken, Message, newId, Payload, setSession, SystemInfo } from "./api";

// ---------------------------------------------------------------- helpers
const STATUS_LABEL: Record<string, [string, string]> = {
  DRAFT: ["Draft", "grey"],
  COLLECTING_REQUIREMENTS: ["Collecting details", "grey"],
  SEARCHING: ["Searching", "blue"],
  AVAILABILITY_CHECKED: ["Searching", "blue"],
  OPTIONS_PRESENTED: ["Choose an option", "blue"],
  AWAITING_USER_CONFIRMATION: ["Awaiting confirmation", "amber"],
  READY_TO_EXECUTE: ["Processing", "blue"],
  EXECUTING: ["Processing", "blue"],
  VERIFYING: ["Processing", "blue"],
  PENDING_PROVIDER_CONFIRMATION: ["Pending provider", "amber"],
  UNKNOWN: ["Checking with provider", "amber"],
  NEEDS_RECONCILIATION: ["Checking with provider", "amber"],
  NEEDS_HUMAN_INTERVENTION: ["Needs attention", "red"],
  CONFIRMED: ["Confirmed (verified)", "green"],
  FAILED: ["Failed", "red"],
  CANCELLED: ["Cancelled", "grey"],
  EXPIRED: ["Expired", "grey"],
};

function StatusBadge({ status }: { status: string }) {
  const [label, color] = STATUS_LABEL[status] ?? [status, "grey"];
  return <span className={`badge badge-${color}`}>{label}</span>;
}

function money(minor: number | null, currency: string | null) {
  if (minor == null || !currency) return "";
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / 100);
}

function localTime(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

// ------------------------------------------------------------------ login
function Login({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata";
      const r = await api.login(name.trim(), tz);
      setSession(r.token, r.user);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h2>Booking Agent</h2>
        <p className="muted">Development login. Enter any name. This is a test system: no real bookings or payments.</p>
        <input autoFocus placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={60} required />
        <button disabled={busy || name.trim().length < 2}>{busy ? "Signing in…" : "Sign in"}</button>
        {error && <p className="error">{error}</p>}
      </form>
    </div>
  );
}

// -------------------------------------------------------- message cards
interface CardProps {
  p: Payload;
  cid: string;
  latest: boolean;
  onError: (m: string) => void;
}

function OptionsCard({ p, cid, latest, onError }: CardProps) {
  const [chosen, setChosen] = useState<string | null>(null);
  async function pick(optionId: string) {
    setChosen(optionId);
    try {
      await api.select(cid, p.booking_id!, p.option_set_id!, optionId);
    } catch (e) {
      setChosen(null);
      onError(e instanceof Error ? e.message : "Could not select");
    }
  }
  return (
    <div>
      <p>{p.text}</p>
      <div className="options">
        {p.options?.map((o) => (
          <div key={o.option_id} className={`option ${chosen === o.option_id ? "chosen" : ""}`}>
            <div className="option-title">{o.title}</div>
            {o.subtitle && <div className="muted small">{o.subtitle}</div>}
            <div className="muted small">{o.provider_name}</div>
            {o.starts_at_utc && <div className="small">{localTime(o.starts_at_utc)}</div>}
            {o.price && <div className="price">{o.price}</div>}
            {o.is_alternative && <div className="alt small">Alternative{o.alternative_reason ? `: ${o.alternative_reason}` : ""}</div>}
            <button disabled={!latest || chosen !== null} onClick={() => pick(o.option_id)}>
              {chosen === o.option_id ? "Selected" : "Select"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ConfirmationCard({ p, latest, onError }: CardProps) {
  const [state, setState] = useState<"idle" | "busy" | "approved" | "rejected">("idle");
  // One key per card: a double click or a retry sends the same key, so it is approved only once.
  const idemKey = useRef(newId());
  const expired = p.expires_at ? new Date(p.expires_at) < new Date() : false;

  async function approve() {
    setState("busy");
    try {
      await api.approve(p.confirmation_id!, p.details_hash!, idemKey.current);
      setState("approved");
    } catch (e) {
      setState("idle");
      onError(e instanceof ApiError ? `${e.message} (${e.code})` : "Could not confirm");
    }
  }
  async function rejectIt() {
    setState("busy");
    try {
      await api.reject(p.confirmation_id!);
      setState("rejected");
    } catch (e) {
      setState("idle");
      onError(e instanceof Error ? e.message : "Could not reject");
    }
  }

  const disabled = !latest || expired || state !== "idle";
  return (
    <div className="confirm">
      <p>{p.text}</p>
      <h4>{p.title}</h4>
      {p.is_mock && <div className="test-note">TEST provider — this will not create a real booking or charge.</div>}
      <table>
        <tbody>
          {p.rows?.map(([k, v]) => (
            <tr key={k}>
              <th>{k}</th>
              <td>{v}</td>
            </tr>
          ))}
          {p.total && (
            <tr className="total">
              <th>Total</th>
              <td>{p.total}</td>
            </tr>
          )}
        </tbody>
      </table>
      {p.terms && p.terms.length > 0 && (
        <ul className="terms small">
          {p.terms.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      )}
      <div className="row">
        <button className="primary" disabled={disabled} onClick={approve}>
          {state === "approved" ? "Confirmed" : state === "busy" ? "Sending…" : "Confirm"}
        </button>
        <button className="secondary" disabled={disabled} onClick={rejectIt}>
          {state === "rejected" ? "Rejected" : "Reject"}
        </button>
        {expired && state === "idle" && <span className="muted small">This confirmation has expired.</span>}
        {!latest && !expired && state === "idle" && <span className="muted small">Replaced by a newer message.</span>}
      </div>
    </div>
  );
}

function StatusCard({ p }: { p: Payload }) {
  return (
    <div>
      <p>{p.text}</p>
      <div className="row small">
        <StatusBadge status={p.status!} />
        {p.provider_reference && <span className="muted">Ref: {p.provider_reference}</span>}
      </div>
    </div>
  );
}

// ----------------------------------------------------------- bookings
function BookingsPanel({ cid, bookings, onError }: { cid: string; bookings: Booking[]; onError: (m: string) => void }) {
  async function act(b: Booking, action: string) {
    try {
      await api.action(b.id, cid, action);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Action failed");
    }
  }
  return (
    <div className="panel">
      <h3>My bookings</h3>
      {bookings.length === 0 && <p className="muted small">No bookings yet.</p>}
      {bookings.map((b) => (
        <div key={b.id} className="booking">
          <div className="booking-title">{b.title ?? b.domain_id}</div>
          <div className="row small">
            <StatusBadge status={b.status} />
            <span className="muted">{b.domain_id}</span>
          </div>
          {b.provider_reference && <div className="small muted">Ref: {b.provider_reference}</div>}
          {b.scheduled_start_utc && <div className="small">{localTime(b.scheduled_start_utc)}</div>}
          {b.total_amount_minor != null && <div className="small">{money(b.total_amount_minor, b.currency)}</div>}
          {b.status === "CONFIRMED" && (
            <div className="row actions">
              <button className="link" onClick={() => act(b, "TRACK_BOOKING")}>
                {b.domain_id === "florist" ? "Track" : "Details"}
              </button>
              {b.domain_id === "florist" && (
                <button className="link" onClick={() => act(b, "UPDATE_BOOKING")}>
                  Change address
                </button>
              )}
              {b.domain_id === "doctor" && (
                <button className="link" onClick={() => act(b, "RESCHEDULE_BOOKING")}>
                  Reschedule
                </button>
              )}
              <button className="link danger" onClick={() => act(b, "CANCEL_BOOKING")}>
                Cancel
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// ----------------------------------------------------- dev fault panel
function FaultPanel({ onError }: { onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [providers, setProviders] = useState<string[]>([]);
  const [modes, setModes] = useState<string[]>([]);
  const [faults, setFaults] = useState<Fault[]>([]);
  const [provider, setProvider] = useState("");
  const [mode, setMode] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await api.faults();
      setProviders(r.providers);
      setModes(r.modes);
      setFaults(r.faults);
      setProvider((p) => p || r.providers[0] || "");
      setMode((m) => m || r.modes[0] || "");
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not load faults");
    }
  }, [onError]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  return (
    <div className="panel">
      <button className="link" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Test tools: provider faults
      </button>
      {open && (
        <div className="faults">
          <p className="muted small">Make the next TEST provider call fail, to see how the agent handles it.</p>
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {providers.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <select value={mode} onChange={(e) => setMode(e.target.value)}>
            {modes.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <div className="row">
            <button onClick={async () => { await api.setFault(provider, mode).catch((e) => onError(e.message)); load(); }}>Add fault</button>
            <button className="secondary" onClick={async () => { await api.clearFaults().catch((e) => onError(e.message)); load(); }}>Clear all</button>
          </div>
          {faults.length === 0 ? (
            <p className="muted small">No active faults.</p>
          ) : (
            <ul className="small">
              {faults.map((f) => (
                <li key={f.provider_key + f.mode}>
                  {f.provider_key}: {f.mode} ×{f.remaining}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ main
function Chat({ info, onLogout }: { info: SystemInfo | null; onLogout: () => void }) {
  const [cid, setCid] = useState<string | null>(sessionStorage.getItem("cid"));
  const [messages, setMessages] = useState<Message[]>([]);
  const [processing, setProcessing] = useState(false);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const lastSeq = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const user = JSON.parse(sessionStorage.getItem("user") || "{}");

  const onError = useCallback((m: string) => setError(m), []);

  const startConversation = useCallback(async () => {
    const r = await api.newConversation();
    sessionStorage.setItem("cid", r.conversation_id);
    lastSeq.current = 0;
    setMessages([]);
    setCid(r.conversation_id);
  }, []);

  useEffect(() => {
    if (!cid) startConversation().catch((e) => setError(e.message));
  }, [cid, startConversation]);

  // Poll messages and bookings about once a second.
  useEffect(() => {
    if (!cid) return;
    let stop = false;
    async function tick() {
      try {
        const r = await api.messages(cid!, lastSeq.current);
        if (r.messages.length) {
          lastSeq.current = r.messages[r.messages.length - 1].seq;
          setMessages((m) => [...m, ...r.messages]);
        }
        setProcessing(r.processing);
        const b = await api.bookings();
        setBookings(b.bookings);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
          if (e.status === 401) onLogout();
          else { sessionStorage.removeItem("cid"); setCid(null); }
          return;
        }
      }
      if (!stop) setTimeout(tick, 1000);
    }
    tick();
    return () => {
      stop = true;
    };
  }, [cid, onLogout]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, processing]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || !cid) return;
    setText("");
    setError("");
    try {
      await api.send(cid, t);
      setProcessing(true);
    } catch (err) {
      setText(t);
      setError(err instanceof Error ? err.message : "Could not send");
    }
  }

  // Only the newest options/confirmation card for a booking stays clickable.
  const latestIndex = new Map<string, number>();
  messages.forEach((m, i) => {
    const p = m.payload;
    if ((p.type === "options" || p.type === "confirmation") && p.booking_id) latestIndex.set(p.booking_id, i);
    if (p.type === "booking_status" && p.booking_id) latestIndex.set(p.booking_id, i);
  });

  return (
    <div className="app">
      <header>
        <strong>Booking Agent</strong>
        {info && (
          <span className={`badge ${info.llm_mode === "claude" ? "badge-green" : "badge-amber"}`}>
            {info.llm_mode === "claude" ? `AI: Claude (${info.llm_model})` : "Offline keyword mode (no API key)"}
          </span>
        )}
        <span className="badge badge-red">TEST providers — no real bookings</span>
        <span className="spacer" />
        <span className="muted small">{user.display_name}</span>
        <button className="link" onClick={() => startConversation().catch((e) => setError(e.message))}>
          New chat
        </button>
        <button className="link" onClick={onLogout}>
          Sign out
        </button>
      </header>
      <main>
        <section className="chat">
          <div className="messages">
            {messages.map((m, i) => {
              const p = m.payload ?? { type: "text", text: m.content };
              const latest = p.booking_id ? latestIndex.get(p.booking_id) === i : true;
              return (
                <div key={m.seq} className={`msg ${m.role}`}>
                  <div className="bubble">
                    {p.type === "options" && cid ? (
                      <OptionsCard p={p} cid={cid} latest={latest} onError={onError} />
                    ) : p.type === "confirmation" && cid ? (
                      <ConfirmationCard p={p} cid={cid} latest={latest} onError={onError} />
                    ) : p.type === "booking_status" ? (
                      <StatusCard p={p} />
                    ) : (
                      <p>{p.text ?? m.content}</p>
                    )}
                  </div>
                </div>
              );
            })}
            {processing && (
              <div className="msg assistant">
                <div className="bubble muted">Working…</div>
              </div>
            )}
            <div ref={bottom} />
          </div>
          {error && (
            <div className="error bar" onClick={() => setError("")}>
              {error} <span className="small">(click to close)</span>
            </div>
          )}
          <form className="composer" onSubmit={send}>
            <input
              placeholder="e.g. Send 12 red roses to Priya in Bangalore tomorrow"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={2000}
            />
            <button disabled={!text.trim()}>Send</button>
          </form>
        </section>
        <aside>
          {cid && <BookingsPanel cid={cid} bookings={bookings} onError={onError} />}
          {info?.environment !== "production" && <FaultPanel onError={onError} />}
        </aside>
      </main>
    </div>
  );
}

export default function App() {
  const [loggedIn, setLoggedIn] = useState(!!getToken());
  const [info, setInfo] = useState<SystemInfo | null>(null);

  useEffect(() => {
    api.systemInfo().then(setInfo).catch(() => setInfo(null));
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setLoggedIn(false);
  }, []);

  return loggedIn ? <Chat info={info} onLogout={logout} /> : <Login onDone={() => setLoggedIn(true)} />;
}
