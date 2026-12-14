export default function TranscriptInput({ samples, sampleId, onPickSample, text, onTextChange, consultationDate, onDateChange, onRun, running }) {
  const current = samples.find((s) => s.id === sampleId);
  return (
    <div className="card">
      <h2><span className="step-no">1</span> Consultation transcript</h2>
      <label className="field-label">Sample transcripts (mock speech recognition)</label>
      <div className="samples">
        {samples.map((s) => (
          <button key={s.id} className={`sample ${s.id === sampleId ? "on" : ""}`} onClick={() => onPickSample(s)}>
            {s.title}
          </button>
        ))}
      </div>
      {current && <p className="muted small">{current.description}</p>}
      <label className="field-label" htmlFor="transcript">Transcript text <span className="muted">(edit it, or paste your own; "Doctor:" and "Patient:" labels are optional)</span></label>
      <textarea id="transcript" value={text} onChange={(e) => onTextChange(e.target.value)} rows={14} spellCheck={false} />
      <div className="row">
        <div>
          <label className="field-label" htmlFor="cdate">Consultation date</label>
          <input id="cdate" type="date" value={consultationDate} onChange={(e) => onDateChange(e.target.value)} />
        </div>
        <button className="primary" onClick={onRun} disabled={running || !text.trim()}>
          {running ? "Running…" : "Run agents ▸"}
        </button>
      </div>
    </div>
  );
}
