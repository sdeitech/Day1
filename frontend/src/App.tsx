import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import Confirmation from "./components/Confirmation";
import DoctorPicker from "./components/DoctorPicker";
import PatientForm from "./components/PatientForm";
import SlotPicker from "./components/SlotPicker";
import type { ChatView } from "./types";

const THREAD_KEY = "clinic_thread_id";
const WELCOME =
  "Hi! I'm the clinic's booking assistant. Tell me what health issue you're facing and I'll find the right doctor for you.";
const EMPTY: Omit<ChatView, "thread_id"> = {
  messages: [{ role: "assistant", content: WELCOME }],
  pending: null,
  appointment: null,
};

export default function App() {
  const [threadId, setThreadId] = useState<string | null>(() => localStorage.getItem(THREAD_KEY));
  const [view, setView] = useState(EMPTY);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // Restore an existing conversation after a page reload.
  useEffect(() => {
    if (threadId) api.get(threadId).then(setView).catch(() => startOver());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [view, busy]);

  const call = async (fn: () => Promise<ChatView>) => {
    setBusy(true);
    setError(null);
    try {
      const data = await fn();
      setView(data);
      setThreadId(data.thread_id);
      localStorage.setItem(THREAD_KEY, data.thread_id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const send = (e: FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    setView((v) => ({ ...v, messages: [...v.messages, { role: "user", content: text }] }));
    call(() => api.send(threadId, text));
  };

  const resume = (value: Record<string, unknown>) => call(() => api.resume(threadId!, value));

  function startOver() {
    localStorage.removeItem(THREAD_KEY);
    setThreadId(null);
    setView(EMPTY);
    setError(null);
  }

  const { pending, appointment } = view;
  const widgetKey = `${pending?.type}-${view.messages.length}`;

  return (
    <div className="app">
      <header>
        <div>
          <h1>City Care Clinic</h1>
          <p>Appointment assistant</p>
        </div>
        <button className="ghost" onClick={startOver} disabled={busy}>Start over</button>
      </header>

      <main className="chat">
        {view.messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.content}</div>
        ))}

        {pending && (
          <div className="bubble assistant">
            {pending.prompt}
            {pending.error && <div className="field-error">{pending.error}</div>}
          </div>
        )}
        {pending?.type === "select_doctors" && (
          <DoctorPicker key={widgetKey} doctors={pending.options} disabled={busy}
            onSubmit={(ids) => resume({ doctor_ids: ids })} />
        )}
        {pending?.type === "select_slot" && (
          <SlotPicker key={widgetKey} groups={pending.options} disabled={busy}
            onSubmit={(id) => resume({ slot_id: id })} />
        )}
        {pending?.type === "patient_details" && (
          <PatientForm key={widgetKey} disabled={busy} onSubmit={(d) => resume(d)} />
        )}
        {appointment && !pending && <Confirmation appt={appointment} onNew={startOver} />}

        {busy && <div className="bubble assistant typing">Thinking…</div>}
        {error && <div className="error">{error}</div>}
        <div ref={bottomRef} />
      </main>

      <form className="composer" onSubmit={send}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={pending ? "Please use the options above…" : "Describe your symptoms…"}
          disabled={busy || !!pending || !!appointment}
          maxLength={1000}
        />
        <button className="primary" disabled={busy || !!pending || !!appointment || !input.trim()}>Send</button>
      </form>
    </div>
  );
}
