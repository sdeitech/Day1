// Tests run without network access: global fetch is replaced with a fake Groq API.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { runPipeline } from "../src/pipeline.js";
import { SAMPLE_TRANSCRIPTS } from "../src/data/transcripts.js";
import { validateRecord } from "../src/agents/validation.js";
import { structuringAgent } from "../src/agents/structuring.js";
import { parseLines } from "../src/agents/transcriptInput.js";
import { callStructured } from "../src/engines/groq.js";

const sample = (id) => SAMPLE_TRANSCRIPTS.find((s) => s.id === id);
const realFetch = globalThis.fetch;
let calls;

const ok = (obj) => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(obj) } }] }), { status: 200 });

/** Fake Groq: answers per JSON-schema name ("speakers", "extraction", "review"). */
function fakeGroq(handlers) {
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, body });
    const handler = handlers[body.response_format.json_schema.name];
    if (!handler) throw new Error(`unexpected call: ${body.response_format.json_schema.name}`);
    return handler(body, calls.length);
  };
}

const FEVER_EXTRACTION = {
  patient_name: "Rahul Sharma", patient_id: "p1001", age: 45, sex: "Male",
  chief_complaint: "fever and headache", duration: "3 days",
  vitals: { bp_systolic: 120, bp_diastolic: 80 },
  history: ["No known history of diabetes"],
  medications: [
    { name: "paracetamol", dose: "500 mg", frequency: "twice daily", action: "start", instructed_by: "doctor", quote: "Start paracetamol 500 mg twice daily after food." },
    { name: "ibuprofen", dose: "400 mg", frequency: null, action: "continue", instructed_by: "patient", quote: "I take ibuprofen sometimes." },
  ],
  investigations: ["Complete Blood Count"],
  diagnosis: "suspected viral fever",
  follow_up_date: "2026-12-17", follow_up_text: "come back for follow-up on 17th December",
  evidence: [
    { field: "patient_name", quote: "My name is Rahul Sharma, patient ID P1001.", speaker: "patient" },
    { field: "patient_id", quote: "patient ID P1001", speaker: "patient" },
    { field: "age", quote: "I am 45 years old.", speaker: "patient" },
    { field: "sex", quote: "How old are you, Mr. Sharma?", speaker: "doctor" },
    { field: "chief_complaint", quote: "I have had fever and headache for the last 3 days.", speaker: "patient" },
    { field: "duration", quote: "for the last 3 days", speaker: "patient" },
    { field: "diagnosis", quote: "This looks like a suspected viral fever.", speaker: "doctor" },
    { field: "follow_up_date", quote: "The patient will return on Friday.", speaker: "doctor" },
  ],
  flags: [{ field: "sex", issue: "Inferred from 'Mr.'" }],
};

beforeEach(() => { calls = []; process.env.GROQ_API_KEY = "test-key"; });
afterEach(() => { globalThis.fetch = realFetch; });

test("pipeline sends every AI step to Groq with a strict schema and builds the record", async () => {
  fakeGroq({
    extraction: () => ok(FEVER_EXTRACTION),
    review: () => ok({ issues: [{ field: "history", severity: "info", type: "missing", message: "Advice to drink fluids not recorded." }] }),
  });
  const t = sample("viral-fever");
  const out = await runPipeline({ text: t.text, consultationDate: t.consultation_date });

  assert.deepEqual(calls.map((c) => c.body.response_format.json_schema.name), ["extraction", "review"]);
  for (const c of calls) {
    assert.equal(c.url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(c.headers.Authorization, "Bearer test-key");
    assert.equal(c.body.model, "openai/gpt-oss-120b");
    assert.equal(c.body.response_format.json_schema.strict, true);
  }
  assert.equal(out.engine, "groq");
  assert.deepEqual(out.record, {
    patient_name: "Rahul Sharma", patient_id: "P1001", age: 45, sex: "Male",
    chief_complaint: "Fever and headache", duration: "3 days",
    vitals: { bp_systolic: 120, bp_diastolic: 80 },
    history: ["No known history of diabetes", "Patient-reported medication: ibuprofen 400 mg"],
    medications: [{ name: "Paracetamol", dose: "500 mg", frequency: "Twice daily", action: "start" }],
    investigations: ["Complete Blood Count"],
    diagnosis: "Suspected viral fever",
    follow_up_date: "2026-12-17",
  });
  const msgs = out.issues.map((i) => `${i.source}:${i.field}:${i.message}`).join("\n");
  assert.match(msgs, /ai:history:Advice to drink fluids/);
  assert.match(msgs, /extraction:sex:Inferred/);
  assert.match(msgs, /rules:follow_up_date:The quote given .* isn't in the transcript/, "made-up quote is flagged");
  assert.match(msgs, /structuring:medications:ibuprofen went to history/);
});

test("unlabeled transcripts get speakers from Groq", async () => {
  fakeGroq({
    speakers: (body) => {
      const n = body.messages[1].content.split("\n").filter((l) => l.startsWith("[L")).length;
      return ok({ lines: Array.from({ length: n }, (_, i) => ({ index: i, speaker: i % 2 ? "patient" : "doctor" })) });
    },
    extraction: () => ok({ ...FEVER_EXTRACTION, evidence: [], flags: [], medications: [] }),
    review: () => ok({ issues: [] }),
  });
  const t = sample("unlabeled-asthma");
  const out = await runPipeline({ text: t.text, consultationDate: t.consultation_date });
  assert.equal(calls[0].body.response_format.json_schema.name, "speakers");
  assert.equal(out.transcript.stats.inferred_lines, out.transcript.stats.total_lines);
  assert.ok(out.transcript.lines.every((l) => l.speaker_source === "inferred" && l.speaker !== "unknown"));
  assert.match(calls[1].body.messages[1].content, /\[L1\] PATIENT:/);
});

test("validation flags 'continue' for a medicine the patient said they stopped", async () => {
  fakeGroq({
    speakers: (body) => {
      const n = body.messages[1].content.split("\n").filter((l) => l.startsWith("[L")).length;
      return ok({ lines: Array.from({ length: n }, (_, i) => ({ index: i, speaker: [1, 2, 4, 6].includes(i) ? "patient" : "doctor" })) });
    },
    extraction: () => ok({ ...FEVER_EXTRACTION, evidence: [], flags: [], medications: [
      { name: "Salbutamol inhaler", dose: "two puffs", frequency: "as needed", action: "continue", instructed_by: "doctor", quote: "continue salbutamol inhaler two puffs as needed when breathless" },
    ] }),
    review: () => ok({ issues: [] }),
  });
  const t = sample("unlabeled-asthma");
  const out = await runPipeline({ text: t.text, consultationDate: t.consultation_date });
  assert.ok(out.issues.some((i) => i.type === "conflict" && /salbutamol/i.test(i.message)));
});

test("Groq rate limits are retried using retry-after", async () => {
  fakeGroq({
    extraction: (_b, n) => (n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "0" } }) : ok({ ok: true })),
  });
  const res = await callStructured({ name: "extraction", system: "s", user: "u", schema: {} });
  assert.deepEqual(res, { ok: true });
  assert.equal(calls.length, 2);
});

test("a failed Groq JSON check is retried once, then reported", async () => {
  const bad = () => new Response(JSON.stringify({ error: { code: "json_validate_failed", message: "Failed to validate JSON" } }), { status: 400 });
  fakeGroq({ extraction: bad });
  await assert.rejects(callStructured({ name: "extraction", system: "s", user: "u", schema: {} }), /Groq API error 400/);
  assert.equal(calls.length, 2);
});

test("a missing GROQ_API_KEY gives a clear error", async () => {
  delete process.env.GROQ_API_KEY;
  await assert.rejects(callStructured({ name: "x", system: "s", user: "u", schema: {} }), (e) => e.status === 401 && /GROQ_API_KEY/.test(e.message));
});

test("validation catches bad formats", () => {
  const issues = validateRecord({
    patient_name: "A", patient_id: "P1", age: 300, sex: "x", chief_complaint: "c", duration: "d",
    vitals: { bp_systolic: 80, bp_diastolic: 120 }, history: [], investigations: [],
    medications: [{ name: "Drug", dose: null, frequency: null, action: "increase" }],
    diagnosis: null, follow_up_date: "2026-02-30",
  }, { consultationDate: "2026-12-14" });
  const fields = issues.filter((i) => i.severity === "error").map((i) => i.field);
  for (const f of ["age", "sex", "vitals", "follow_up_date", "medications[0].action"]) assert.ok(fields.includes(f), f);
});

test("missing required fields stay null and are flagged", () => {
  const { record } = structuringAgent({ draft: { patient_name: "Kavita Rao.", chief_complaint: "dry cough", duration: "10 days" } });
  assert.equal(record.patient_name, "Kavita Rao");
  assert.equal(record.age, null);
  const missing = validateRecord(record).filter((i) => i.type === "missing" && i.severity === "error").map((i) => i.field);
  assert.deepEqual(missing.sort(), ["age", "patient_id", "sex"]);
});

test("transcript labels are parsed", () => {
  const lines = parseLines("Dr: Hello\nPatient - Hi\nunlabeled");
  assert.deepEqual(lines.map((l) => l.speaker), ["doctor", "patient", "unknown"]);
});
