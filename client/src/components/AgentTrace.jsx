const ICON = { done: "✓", failed: "✕", running: "…", awaiting: "●", pending: "○" };

export default function AgentTrace({ steps, trace, running, approved, model }) {
  return (
    <div className="card">
      <h2><span className="step-no">2</span> Agent workflow <span className="muted small">(Groq{model ? ` · ${model}` : ""})</span></h2>
      <ol className="trace">
        {steps.map((s, i) => {
          const t = trace?.find((x) => x.agent === s.agent);
          let status = t?.status ?? (running ? (i === 0 || trace?.length === i ? "running" : "pending") : "pending");
          if (s.agent === "doctor" && approved) status = "done";
          return (
            <li key={s.agent} className={`trace-step ${status}`}>
              <span className="trace-icon">{ICON[status]}</span>
              <div>
                <div className="trace-name">
                  {s.name} {t?.ms != null && <span className="muted small">{(t.ms / 1000).toFixed(1)}s</span>}
                </div>
                <div className="trace-summary">
                  {s.agent === "doctor" && approved ? "Approved by the doctor" : t?.summary ?? (status === "running" ? "Working…" : "")}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
