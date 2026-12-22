import { useState } from "react";

function Step({ step }) {
  const [open, setOpen] = useState(false);
  if (step.type === "thinking")
    return <li className="step thinking"><span className="kind">reasoning</span><p>{step.text}</p></li>;
  if (step.type === "note")
    return <li className="step note"><span className="kind">note</span><p>{step.text}</p></li>;
  if (step.type === "guardrail")
    return (
      <li className="step guardrail">
        <span className="kind">guardrail</span> <code>{step.name}</code>
        {step.detail && <pre>{typeof step.detail === "string" ? step.detail : JSON.stringify(step.detail, null, 2)}</pre>}
      </li>
    );
  return (
    <li className={`step tool ${step.is_error ? "failed" : "ok"}`}>
      <button className="linklike" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="kind">tool</span> <code>{step.name}</code>
        <span className="status">{step.is_error ? `✗ ${step.output?.error?.type}` : "✓"}</span>
        <span className="ms">{step.duration_ms} ms</span>
      </button>
      {open && (
        <div className="io">
          <h5>input</h5>
          <pre>{JSON.stringify(step.input, null, 2)}</pre>
          <h5>result</h5>
          <pre>{JSON.stringify(step.output, null, 2)}</pre>
        </div>
      )}
    </li>
  );
}

export default function TraceView({ traces }) {
  if (traces.length === 0)
    return (
      <section className="card">
        <h3>Agent trace</h3>
        <p className="muted">Reasoning, tool calls and guardrail checks for each message appear here.</p>
      </section>
    );
  return (
    <section className="card trace">
      <h3>Agent trace</h3>
      {[...traces].reverse().map((t, i) => (
        <details key={traces.length - i} open={i === 0}>
          <summary>
            “{t.userText.length > 48 ? `${t.userText.slice(0, 48)}…` : t.userText}”
            <span className="muted"> · {t.steps.filter((s) => s.type === "tool_call").length} tool calls · {t.usage?.model_calls ?? 0} model calls</span>
          </summary>
          <ol className="steps">{t.steps.map((s, j) => <Step key={j} step={s} />)}</ol>
        </details>
      ))}
    </section>
  );
}
