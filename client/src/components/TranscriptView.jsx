import { useEffect, useRef } from "react";

export default function TranscriptView({ lines, notes, highlight }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector(".hl")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight]);
  return (
    <div className="card" ref={ref}>
      {notes.map((n, i) => <div key={i} className="alert warn small">{n}</div>)}
      <ul className="tx">
        {lines.map((l) => (
          <li key={l.index} className={`${l.speaker} ${l.index === highlight ? "hl" : ""}`}>
            <span className={`spk ${l.speaker}`}>
              {l.speaker}
              {l.speaker_source === "inferred" && <em title="Speaker worked out by the Transcript Input Agent"> (inferred)</em>}
            </span>
            <span className="tx-text">{l.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
