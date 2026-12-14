import { useState } from "react";
import { issueKey } from "../util.js";

const LABEL = { error: "Errors", warning: "Warnings", info: "Notes" };
const SOURCE = { rules: "rule check", ai: "AI reviewer", extraction: "extraction agent", structuring: "structuring agent" };

export default function IssueSummary({ issues, counts, acknowledged, onToggleAck }) {
  const [open, setOpen] = useState(true);
  if (!issues.length) return <div className="card issues ok">✓ No issues found. Check the record against the transcript before approving.</div>;
  const sorted = [...issues].sort((a, b) => ["error", "warning", "info"].indexOf(a.severity) - ["error", "warning", "info"].indexOf(b.severity));
  return (
    <div className="card issues">
      <button className="issues-head" onClick={() => setOpen(!open)}>
        <b>Validation results</b>
        {["error", "warning", "info"].map((s) => counts[s] ? <span key={s} className={`pill ${s}`}>{counts[s]} {LABEL[s]}</span> : null)}
        {counts.reviewed ? <span className="pill reviewed">{counts.reviewed} reviewed</span> : null}
        <span className="muted small">{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <ul className="issue-list">
          {sorted.map((i, k) => {
            const ackable = i.source !== "rules" && i.source !== "structuring";
            const done = ackable && acknowledged.has(issueKey(i));
            return (
              <li key={k} className={`${i.severity} ${done ? "acked" : ""}`}>
                <span className={`dot ${i.severity}`} />
                <span className="issue-field">{i.field}</span>
                <span className="issue-msg">{i.message}</span>
                <span className="issue-src">
                  {i.type} · {SOURCE[i.source] ?? i.source}
                  {ackable && <button className="ack" onClick={() => onToggleAck(i)}>{done ? "✓ Reviewed" : "Mark reviewed"}</button>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
