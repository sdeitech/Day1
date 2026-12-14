# Consultation Record Assistant

A small agentic AI app that reads doctor-patient consultation transcripts (mock speech-recognition text), pulls out structured medical information, validates it and shows it to a doctor to check, edit and approve. Records can be exported as JSON.

**Stack:** React (Vite) · Node.js + Express · **Groq** (`openai/gpt-oss-120b`) for all AI steps.

## Quick start

1. Put your Groq key in a `.env` file in the project root (git-ignored; see `.env.example`):

   ```bash
   GROQ_API_KEY=gsk_...
   ```

2. Install and run:

   ```bash
   npm install
   npm run dev            # UI on http://localhost:5173, API on :3001
   ```

Other commands:

```bash
npm test                     # server tests (a fake Groq API, so no network or key needed)
npm run build && npm start   # production: Express serves the built UI on http://localhost:3001
```

Environment variables: `GROQ_API_KEY` (required), `GROQ_MODEL` (default `openai/gpt-oss-120b`), `GROQ_MAX_TOKENS` (default 6000), `PORT` (default 3001).

**Groq free tier:** keys are limited to about 8,000 tokens a minute, which is roughly one consultation per minute. When Groq returns a rate-limit error, the server waits as long as Groq asks and retries (up to about 65 seconds), so a run straight after another can take up to a minute.

## Agent workflow

Every AI step is one Groq call that must return JSON matching a strict JSON schema (`server/src/engines/groq.js`).

| # | Agent | What it does | Groq call |
|---|---|---|---|
| 1 | **Transcript Input** (`server/src/agents/transcriptInput.js`) | Checks the input, splits it into numbered lines and reads `Doctor:` / `Patient:` labels | Labels the speaker on any unlabeled line (`speakers` schema, effort `low`) |
| 2 | **Medical Information Extraction** (`extraction.js`) | Extracts every field, with a **verbatim quote and the speaker** behind each value and flags for anything uncertain | `extraction` schema (effort `high`, sent to Groq as `medium`) |
| 3 | **Validation** (`validation.js`) | Groq review for conflicts, misattributed statements and hedged diagnoses. Then deterministic checks on Groq's output: required fields, formats and ranges (age, sex, BP, ISO date, follow-up after the visit), medication actions, duplicate drugs, **quotes that must appear in the transcript**, medications that must come from a *doctor* line, and "continue" for a drug the patient said they had stopped. | `review` schema (effort `medium`, sent as `low`) |
| 4 | **Medical Structuring** (`structuring.js`) | Turns Groq's validated JSON into the final record: standardises types and case, removes duplicates, drops working fields (quotes, flags) and **moves patient-reported medicines out of `medications` into `history`**. Never fills in missing values. | none (deterministic) |
| 5 | **Final Review** (UI) | The doctor edits the fields (re-checked on every edit), opens the quote behind a value and marks AI findings as reviewed, then approves with their name. The server **refuses to save while errors remain**. | none |

`server/src/pipeline.js` runs the steps in order and returns a trace (status, timing and summary for each agent), which the UI shows.

**About the effort settings:** Groq's `gpt-oss` models take a reasoning effort, and the app sends one level lower than each agent asks for. On the samples this gave the same extractions at about half the tokens, and it keeps the output from hitting the token cap partway through the JSON.

**Retries:** a rate-limit error is retried after the `retry-after` delay. A failed Groq JSON check (`json_validate_failed`) is retried once.

## How the safety rules are enforced

- **Never invent data:** the prompt says to use null or empty when something isn't stated. Every value needs a verbatim quote, and the Validation Agent flags any value whose quote isn't in the transcript or that has no quote.
- **Doctor instructions vs patient statements:** every line carries a speaker. A medication only counts if the doctor gave the instruction. Patient-reported drugs go to `history` as "Patient-reported medication: …".
- **Medication actions** are limited to `start | continue | stop` by the schema and checked again.
- **Conflicts** (two ages, two BP readings, a relative follow-up date, a hedged diagnosis) are shown as warnings next to the field.
- **AI findings:** rule errors clear when the field is fixed. Findings from the Groq reviewer or the extraction step can't be cleared by editing, so the doctor checks each one and clicks **Mark reviewed**. Approval is blocked until every error is fixed or reviewed.
- **Doctor sign-off:** the record stays a DRAFT until a named doctor approves it. `POST /api/records` re-checks the record and rejects it if required fields are missing or a format is invalid. Exporting before approval asks for confirmation and adds `_DRAFT` to the file name.

## Sample transcripts (`server/src/data/transcripts.js`)

1. **Fever and headache:** clean case; gives the JSON shown below.
2. **Hypertension review:** start, continue and stop medications in one visit; a relative follow-up date.
3. **Back pain with conflicting details:** two ages, two BP readings, a self-medicated painkiller, no patient ID or sex.
4. **Breathlessness (no speaker labels):** speakers must be inferred; the doctor says to "continue" an inhaler the patient had stopped.
5. **Cough (missing information):** checks that nothing is made up.

## API

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/health` | — | `{ provider: "groq", available, model }` |
| GET | `/api/transcripts` | — | sample transcripts |
| POST | `/api/extract` | `{ text, consultation_date }` | `{ record, issues, trace, transcript, draft, model }` |
| POST | `/api/validate` | `{ record, consultation_date }` | `{ record, issues }` (rule checks on an edited record; no Groq call) |
| POST | `/api/records` | `{ record, consultation_date, verified_by }` | saved verified record (422 if errors remain) |
| GET | `/api/records` | — | verified records (`server/data/records/*.json`) |

## Output format

```json
{
  "patient_name": "Rahul Sharma",
  "patient_id": "P1001",
  "age": 45,
  "sex": "Male",
  "chief_complaint": "Fever and headache",
  "duration": "3 days",
  "vitals": { "bp_systolic": 120, "bp_diastolic": 80 },
  "history": ["No known history of diabetes"],
  "medications": [{ "name": "Paracetamol", "dose": "500 mg", "frequency": "Twice daily", "action": "start" }],
  "investigations": ["Complete Blood Count"],
  "diagnosis": "Suspected viral fever",
  "follow_up_date": "2026-12-17"
}
```

## Notes

- This is a demo with fictional data. It is not a medical device, and the records it produces must be checked by a clinician.
- Transcripts are sent to Groq's API. Check that this is allowed before using real patient conversations.
