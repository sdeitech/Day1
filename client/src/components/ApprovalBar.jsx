import { useState } from "react";

export default function ApprovalBar({ counts, approved, onApprove, onExport }) {
  const [doctor, setDoctor] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const blocked = counts.blocking > 0;
  const canApprove = !approved && !blocked && checked && doctor.trim() && !busy;

  async function submit() {
    setBusy(true);
    setErr(null);
    try {
      await onApprove(doctor.trim());
      setChecked(false);
    } catch (e) {
      setErr(e.data?.issues ? `${e.message} ${e.data.issues.map((i) => i.message).join(" ")}` : e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card approval">
      <h2><span className="step-no">3</span> Doctor review &amp; approval</h2>
      {blocked && <div className="alert error small">{counts.blocking} error{counts.blocking > 1 ? "s" : ""} still open. Fix the field, or, for an AI or extraction finding, check it against the transcript and click "Mark reviewed".</div>}
      {counts.warning > 0 && !blocked && <div className="alert warn small">{counts.warning} warning{counts.warning > 1 ? "s" : ""}: check each one against the transcript.</div>}
      <div className="row wrap">
        <input placeholder="Reviewing doctor (e.g. Dr. A. Kapoor)" value={doctor} onChange={(e) => setDoctor(e.target.value)} disabled={!!approved} />
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} disabled={!!approved} />
          I have checked this record against the consultation.
        </label>
      </div>
      <div className="row">
        <button className="primary" disabled={!canApprove} onClick={submit}>{approved ? "✔ Approved & saved" : busy ? "Saving…" : "Approve & save"}</button>
        <button onClick={onExport}>{approved ? "Export JSON" : "Export draft JSON"}</button>
      </div>
      {err && <div className="alert error small">{err}</div>}
    </div>
  );
}
