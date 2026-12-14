import { evidenceFor, findLineIndex, issuesFor } from "../util.js";

const toNumOrRaw = (v) => (v.trim() === "" ? null : /^-?\d+$/.test(v.trim()) ? Number(v.trim()) : v);
const toStrOrNull = (v) => (v.trim() === "" ? null : v);

function Issues({ list }) {
  if (!list.length) return null;
  return (
    <ul className="inline-issues">
      {list.map((i, k) => <li key={k} className={i.severity}>{i.message}</li>)}
    </ul>
  );
}

function Evidence({ items, lines, onShowLine }) {
  if (!items?.length) return null;
  return (
    <div className="evidence">
      {items.slice(0, 3).map((e, k) => (
        <button key={k} className="quote" title="Show this line in the transcript" onClick={() => onShowLine(findLineIndex(lines, e.quote))}>
          <span className={`spk-mini ${e.speaker}`}>{e.speaker}</span> “{e.quote}”
        </button>
      ))}
    </div>
  );
}

function Field({ label, required, name, ctx, children, wide }) {
  const list = issuesFor(ctx.issues, name, true);
  const sev = list.some((i) => i.severity === "error") ? "has-error" : list.some((i) => i.severity === "warning") ? "has-warning" : "";
  return (
    <div className={`field ${sev} ${wide ? "wide" : ""}`}>
      <label className="field-label">{label}{required && <span className="req">*</span>}</label>
      {children}
      <Issues list={list} />
      <Evidence items={evidenceFor(ctx.evidence, name)} lines={ctx.lines} onShowLine={ctx.onShowLine} />
    </div>
  );
}

function ListEditor({ items, onChange, placeholder }) {
  return (
    <div className="list-editor">
      {items.map((v, i) => (
        <div key={i} className="list-row">
          <input value={v} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
          <button className="icon" title="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button className="ghost small" onClick={() => onChange([...items, ""])}>+ Add {placeholder}</button>
    </div>
  );
}

function MedicationEditor({ meds, onChange, issues }) {
  const set = (i, key, value) => onChange(meds.map((m, j) => (j === i ? { ...m, [key]: value } : m)));
  return (
    <div className="meds">
      <div className="med-row head">
        <span>Name</span><span>Dose</span><span>Frequency</span><span>Action</span><span />
      </div>
      {meds.map((m, i) => {
        const rowIssues = issuesFor(issues, `medications[${i}]`, true);
        return (
          <div key={i}>
            <div className={`med-row ${rowIssues.some((x) => x.severity === "error") ? "has-error" : ""}`}>
              <input value={m.name ?? ""} onChange={(e) => set(i, "name", e.target.value)} placeholder="Medication" />
              <input value={m.dose ?? ""} onChange={(e) => set(i, "dose", toStrOrNull(e.target.value))} placeholder="not stated" />
              <input value={m.frequency ?? ""} onChange={(e) => set(i, "frequency", toStrOrNull(e.target.value))} placeholder="not stated" />
              <select value={m.action ?? ""} onChange={(e) => set(i, "action", e.target.value || null)} className={`action ${m.action ?? "none"}`}>
                <option value="">—</option>
                <option value="start">start</option>
                <option value="continue">continue</option>
                <option value="stop">stop</option>
              </select>
              <button className="icon" title="Remove" onClick={() => onChange(meds.filter((_, j) => j !== i))}>✕</button>
            </div>
            <Issues list={rowIssues} />
          </div>
        );
      })}
      <button className="ghost small" onClick={() => onChange([...meds, { name: "", dose: null, frequency: null, action: null }])}>+ Add medication</button>
    </div>
  );
}

export default function ReviewForm({ record, onChange, issues, evidence, lines, onShowLine }) {
  const ctx = { issues, evidence, lines, onShowLine };
  const set = (key, value) => onChange({ ...record, [key]: value });
  const setVital = (key, value) => onChange({ ...record, vitals: { ...record.vitals, [key]: value } });

  return (
    <div className="card review">
      <fieldset>
        <legend>Patient</legend>
        <div className="grid">
          <Field label="Patient name" required name="patient_name" ctx={ctx}>
            <input value={record.patient_name ?? ""} onChange={(e) => set("patient_name", toStrOrNull(e.target.value))} placeholder="not stated" />
          </Field>
          <Field label="Patient ID" required name="patient_id" ctx={ctx}>
            <input value={record.patient_id ?? ""} onChange={(e) => set("patient_id", toStrOrNull(e.target.value))} placeholder="not stated" />
          </Field>
          <Field label="Age" required name="age" ctx={ctx}>
            <input inputMode="numeric" value={record.age ?? ""} onChange={(e) => set("age", toNumOrRaw(e.target.value))} placeholder="not stated" />
          </Field>
          <Field label="Sex" required name="sex" ctx={ctx}>
            <select value={record.sex ?? ""} onChange={(e) => set("sex", e.target.value || null)}>
              <option value="">not stated</option>
              <option>Male</option>
              <option>Female</option>
              <option>Other</option>
            </select>
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend>Presenting complaint</legend>
        <div className="grid">
          <Field label="Chief complaint" required name="chief_complaint" ctx={ctx} wide>
            <input value={record.chief_complaint ?? ""} onChange={(e) => set("chief_complaint", toStrOrNull(e.target.value))} placeholder="not stated" />
          </Field>
          <Field label="Duration" required name="duration" ctx={ctx}>
            <input value={record.duration ?? ""} onChange={(e) => set("duration", toStrOrNull(e.target.value))} placeholder="not stated" />
          </Field>
        </div>
      </fieldset>

      <fieldset>
        <legend>Vitals</legend>
        <Field label="Blood pressure (mmHg)" name="vitals" ctx={ctx}>
          <div className="bp">
            <input inputMode="numeric" value={record.vitals?.bp_systolic ?? ""} onChange={(e) => setVital("bp_systolic", toNumOrRaw(e.target.value))} placeholder="systolic" />
            <span>/</span>
            <input inputMode="numeric" value={record.vitals?.bp_diastolic ?? ""} onChange={(e) => setVital("bp_diastolic", toNumOrRaw(e.target.value))} placeholder="diastolic" />
          </div>
        </Field>
      </fieldset>

      <fieldset>
        <legend>History</legend>
        <Field name="history" ctx={ctx} label="Relevant medical history" wide>
          <ListEditor items={record.history} onChange={(v) => set("history", v)} placeholder="history item" />
        </Field>
      </fieldset>

      <fieldset>
        <legend>Medications <span className="muted small">(only what the doctor instructed)</span></legend>
        <MedicationEditor meds={record.medications} onChange={(v) => set("medications", v)} issues={issues} />
        <Issues list={issues.filter((i) => i.field === "medications")} />
      </fieldset>

      <fieldset>
        <legend>Plan</legend>
        <div className="grid">
          <Field label="Investigations" name="investigations" ctx={ctx} wide>
            <ListEditor items={record.investigations} onChange={(v) => set("investigations", v)} placeholder="investigation" />
          </Field>
          <Field label="Diagnosis" name="diagnosis" ctx={ctx} wide>
            <input value={record.diagnosis ?? ""} onChange={(e) => set("diagnosis", toStrOrNull(e.target.value))} placeholder="not stated" />
          </Field>
          <Field label="Follow-up date" name="follow_up_date" ctx={ctx}>
            <input type="date" value={record.follow_up_date ?? ""} onChange={(e) => set("follow_up_date", e.target.value || null)} />
          </Field>
        </div>
      </fieldset>
    </div>
  );
}
