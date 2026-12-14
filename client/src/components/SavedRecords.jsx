import { useEffect, useState } from "react";
import { api } from "../api.js";
import { downloadJSON } from "../util.js";

export default function SavedRecords({ refreshKey }) {
  const [items, setItems] = useState([]);
  useEffect(() => { api.records().then(setItems).catch(() => {}); }, [refreshKey]);
  if (!items.length) return null;
  return (
    <div className="card">
      <h2>Verified records <span className="muted small">({items.length})</span></h2>
      <ul className="saved">
        {items.slice(0, 8).map((r) => (
          <li key={r.id}>
            <div>
              <b>{r.record.patient_name ?? "—"}</b> <span className="muted">{r.record.patient_id}</span>
              <div className="muted small">{r.record.diagnosis ?? "No diagnosis"} · verified by {r.verified_by}</div>
            </div>
            <button className="ghost" onClick={() => downloadJSON(r.record, `${r.record.patient_id ?? r.id}_${r.consultation_date ?? ""}.json`)}>JSON</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
