import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import { downloadJSON, issueKey, today } from "./util.js";
import TranscriptInput from "./components/TranscriptInput.jsx";
import AgentTrace from "./components/AgentTrace.jsx";
import ReviewForm from "./components/ReviewForm.jsx";
import TranscriptView from "./components/TranscriptView.jsx";
import IssueSummary from "./components/IssueSummary.jsx";
import ApprovalBar from "./components/ApprovalBar.jsx";
import SavedRecords from "./components/SavedRecords.jsx";

const PIPELINE_STEPS = [
  { name: "Transcript Input", agent: "transcript-input" },
  { name: "Medical Information Extraction", agent: "extraction" },
  { name: "Validation", agent: "validation" },
  { name: "Medical Structuring", agent: "structuring" },
  { name: "Final Review", agent: "doctor" },
];

export default function App() {
  const [health, setHealth] = useState(null);
  const [samples, setSamples] = useState([]);
  const [sampleId, setSampleId] = useState("");
  const [text, setText] = useState("");
  const [consultationDate, setConsultationDate] = useState(today());

  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null); // pipeline output
  const [record, setRecord] = useState(null); // doctor-editable record
  const [issues, setIssues] = useState([]);
  const [acknowledged, setAcknowledged] = useState(() => new Set()); // keys of AI/extraction issues the doctor has reviewed
  const [dirty, setDirty] = useState(false);
  const [approved, setApproved] = useState(null); // saved record after approval
  const [tab, setTab] = useState("review");
  const [highlightLine, setHighlightLine] = useState(-1);
  const [savedCount, setSavedCount] = useState(0);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ ok: false }));
    api.transcripts().then((s) => {
      setSamples(s);
      if (s[0]) pickSample(s[0]);
    }).catch((e) => setError(e.message));
  }, []);

  function pickSample(s) {
    setSampleId(s.id);
    setText(s.text);
    setConsultationDate(s.consultation_date);
  }

  async function runAgents() {
    setRunning(true);
    setError(null);
    setApproved(null);
    setResult(null);
    setRecord(null);
    try {
      const out = await api.extract({ text, consultation_date: consultationDate });
      setResult(out);
      setRecord(out.record);
      setIssues(out.issues);
      setAcknowledged(new Set());
      setDirty(false);
      setTab("review");
    } catch (e) {
      setError(e.message);
      if (e.data?.trace) setResult({ trace: e.data.trace, failed: true });
    } finally {
      setRunning(false);
    }
  }

  // Re-check the edited record (rule checks) after a short pause in typing.
  // Issues that come from the transcript (conflicts, quotes, AI review) stay until the doctor sees them.
  const timer = useRef(null);
  function updateRecord(next) {
    setRecord(next);
    setDirty(true);
    setApproved(null);
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const v = await api.validate({ record: next, consultation_date: consultationDate });
        setIssues((prev) => [...v.issues, ...prev.filter((i) => i.source !== "rules" && i.source !== "structuring")]);
      } catch {
        /* keep the previous issues */
      }
    }, 400);
  }

  // Rule errors clear when the doctor fixes the field. AI and extraction findings are judgement
  // calls that editing can't clear, so the doctor marks them reviewed instead.
  const isOpen = (i) => i.source === "rules" || i.source === "structuring" || !acknowledged.has(issueKey(i));
  const counts = useMemo(() => ({
    blocking: issues.filter((i) => i.severity === "error" && isOpen(i)).length,
    reviewed: issues.filter((i) => !isOpen(i)).length,
    error: issues.filter((i) => i.severity === "error").length,
    warning: issues.filter((i) => i.severity === "warning").length,
    info: issues.filter((i) => i.severity === "info").length,
  }), [issues, acknowledged]);

  function toggleAck(issue) {
    setAcknowledged((prev) => {
      const next = new Set(prev);
      const k = issueKey(issue);
      next.has(k) ? next.delete(k) : next.add(k);
      return next;
    });
  }

  async function approve(verifiedBy) {
    const saved = await api.save({
      record,
      consultation_date: consultationDate,
      verified_by: verifiedBy,
      source: { sample_id: sampleId || null, provider: "groq", model: result?.model },
    });
    setApproved(saved);
    setDirty(false);
    setSavedCount((n) => n + 1);
    return saved;
  }

  function exportJSON() {
    const name = (record.patient_id || record.patient_name || "record").toString().replace(/\W+/g, "_");
    if (!approved && !window.confirm("A doctor hasn't approved this record yet. Export it as a DRAFT anyway?")) return;
    downloadJSON(record, `${name}_${consultationDate}${approved ? "" : "_DRAFT"}.json`);
  }

  function showLine(index) {
    setHighlightLine(index);
    setTab("transcript");
  }

  const trace = result?.trace ?? (running ? [] : null);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">✚</span>
          <div>
            <h1>Consultation Record Assistant</h1>
            <p>Turns doctor-patient transcripts into structured records using agents. A doctor checks every record.</p>
          </div>
        </div>
        <div className="engine">
          <label>AI model</label>
          <span className={`model-badge ${health && !health.available ? "off" : ""}`}>Groq {health?.model ? <small>{health.model}</small> : null}</span>
          {health && !health.available && (
            <span className="hint warn">No Groq key: add <code>GROQ_API_KEY</code> to <code>.env</code> and restart the server.</span>
          )}
        </div>
      </header>

      <main className="layout">
        <section className="col-left">
          <TranscriptInput
            samples={samples}
            sampleId={sampleId}
            onPickSample={pickSample}
            text={text}
            onTextChange={(t) => { setText(t); setSampleId(""); }}
            consultationDate={consultationDate}
            onDateChange={setConsultationDate}
            onRun={runAgents}
            running={running}
          />
          <AgentTrace steps={PIPELINE_STEPS} trace={trace} running={running} approved={!!approved} model={result?.model ?? health?.model} />
          <SavedRecords refreshKey={savedCount} />
        </section>

        <section className="col-right">
          {error && <div className="alert error">⚠ {error}</div>}
          {!record && !running && !error && (
            <div className="empty card">
              <h2>No record yet</h2>
              <p>Pick a sample transcript (or paste your own), then click <b>Run agents</b>. The draft record shows up here for you to check, edit and approve.</p>
            </div>
          )}
          {running && (
            <div className="empty card">
              <div className="spinner" />
              <p>The agents are reading the consultation…</p>
            </div>
          )}
          {record && (
            <>
              <div className={`status-banner ${approved ? "ok" : "draft"}`}>
                {approved ? (
                  <>✔ Verified by <b>{approved.verified_by}</b> on {new Date(approved.verified_at).toLocaleString()} (record {approved.id})</>
                ) : (
                  <>DRAFT: not a final medical record until a doctor checks and approves it.{dirty ? " Has unsaved edits." : ""}</>
                )}
              </div>
              <IssueSummary issues={issues} counts={counts} acknowledged={acknowledged} onToggleAck={toggleAck} />
              <div className="tabs">
                {[["review", "Review & edit"], ["transcript", "Transcript"], ["json", "JSON"]].map(([k, label]) => (
                  <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>
                ))}
              </div>
              {tab === "review" && (
                <ReviewForm record={record} onChange={updateRecord} issues={issues} evidence={result?.draft?.evidence} lines={result?.transcript?.lines ?? []} onShowLine={showLine} />
              )}
              {tab === "transcript" && <TranscriptView lines={result?.transcript?.lines ?? []} notes={result?.transcript?.notes ?? []} highlight={highlightLine} />}
              {tab === "json" && <pre className="json card">{JSON.stringify(record, null, 2)}</pre>}
              <ApprovalBar counts={counts} approved={approved} onApprove={approve} onExport={exportJSON} />
            </>
          )}
        </section>
      </main>
    </div>
  );
}
