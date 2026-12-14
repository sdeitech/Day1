# Intake Agent (Day 2)

An AI agent that turns **free text or voice** into a **structured, source-linked JSON record**. It handles two use cases:

| Form | Captures |
|---|---|
| **Medical consultation** | patient_name\*, patient_id\*, age\*, sex\*, chief_complaint\*, duration\*, vitals (bp_systolic, bp_diastolic), history[], medications[] (name\*, dose\*, frequency\*, action: start / continue / stop), investigations[], diagnosis, follow_up_date |
| **Freight booking** | customer_name\*, company\*, contact_phone\*, contact_email, origin_city\*, origin_pincode\*, destination_city\*, destination_pincode\*, commodity\*, package_type, package_count\*, weight_kg\*, dimensions, hazardous\*, pickup_date\*, vehicle_type, insurance_required |

\* = required

What the agent does with each message:

1. **Works out which form fits.** The AI reads the message for meaning (not just keywords) and gives a reason and a confidence. You can also pick the form yourself.
2. **Extracts every field.** It understands speech transcripts, Hindi and Hinglish, spoken numbers ("one forty over ninety" → 140/90), unit conversions (tonnes → kg) and relative dates ("this Friday" → a real date).
3. **Proves where each value came from.** Every value carries the exact words, their character span in the input and, for voice, the time in the recording. The server checks that the words really are in the input. It never trusts the AI on this.
4. **Checks the record.** It flags missing required fields, invalid PIN codes, phone numbers and emails, impossible blood pressures (e.g. 100/140), past pickup dates, duplicate medicines, and values it had to infer.
5. **Asks for what's missing.** You answer by typing or speaking, and it updates the same record.

---

## 1. Set up

You need **Node.js 20.12 or newer** ([nodejs.org](https://nodejs.org)).

```bash
cd Day2
npm install          # also installs the web app's packages
```

## 2. Add your API key

Create a file called **`.env`** inside the **`Day2`** folder, next to `package.json`, and add one provider's key:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=paste-your-key-here
```

- **Gemini** (recommended, free tier): get a key at **aistudio.google.com/apikey**. It also transcribes uploaded audio, with timestamps.
- **OpenAI:** `LLM_PROVIDER=openai` and `OPENAI_API_KEY=sk-...`
- **Claude:** `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=sk-ant-...` (live dictation works; audio upload needs Gemini or OpenAI)

`.env.example` lists every setting. `.env` is git-ignored, so it is never committed.

## 3. Run

```bash
npm start
```

This builds the web app and opens **http://localhost:3001**. Day 1 uses port 3000, so both can run at once. Keep the terminal open; press Ctrl+C to stop.

| Command | What it does |
|---|---|
| `npm start` | Build the web app, then run everything |
| `npm run serve` | Run without rebuilding (faster when `client/` hasn't changed) |
| `npm run dev:api` + `npm run dev:ui` | Develop the UI with live reload on http://localhost:4200 |
| `npm run typecheck` | Type-check the backend |

---

## Using it

- **Type** in the box, or click a **sample** on the right to see it work.
- **🎤 Dictate:** click the mic and speak; words appear as you talk (Chrome or Edge). Pick your language next to it. Shift+click records first and transcribes afterwards (any browser).
- **⬆ Upload audio:** mp3, wav, m4a, webm or ogg, up to about 14 MB.
- The text lands in the box first, so you can fix it before pressing **Enter**.
- **Answer the agent's questions** in the same box. It updates the record instead of starting a new one.
- **Edit any field** by hand. It is re-checked instantly and marked *edited*.
- **Hover a quote** under a field to highlight those exact words in the conversation.
- **Save** keeps the record on this computer (`Day2/data/records.json`). Saved records are listed on the left.
- **`</>` JSON view:** *With sources & status* (full document) or *Values only*. Copy or download either one.

---

## The JSON output

Every field looks like this:

```json
{
  "key": "patient_name",
  "path": "patient_name",
  "label": "Patient name",
  "type": "string",
  "required": true,
  "status": "extracted",
  "value": "Kiran Rao",
  "unit": null,
  "source": {
    "input": 0,
    "text": "Patient Kiran Rao",
    "start": 0,
    "end": 17,
    "verified": true,
    "match": "exact",
    "time": { "start": 0, "end": 5.9 }
  },
  "reasoning": null,
  "issues": [],
  "items": null,
  "fields": null
}
```

**`status`** is one of:

| status | meaning |
|---|---|
| `extracted` | Stated in the input; see `source` |
| `inferred` | Worked out, not said outright (e.g. *hazardous* from "lithium batteries", total weight = 12 × 350 kg); see `reasoning` |
| `edited` | Typed or corrected by a person |
| `needs_review` | Has a value, with a warning to confirm |
| `invalid` | Has a value that fails a check (see `issues`) |
| `missing` | Required, but not given |
| `not_provided` | Optional, not mentioned |

**`source`** says where the value came from:

| key | meaning |
|---|---|
| `input` | Which message (0 = first) in `inputs[]` |
| `text` | The words, exactly as they appear in that message |
| `start`, `end` | Character offsets: `inputs[input].text.slice(start, end) === text` |
| `verified` | `true` only if the server found the words in the message |
| `match` | `exact`, `case_insensitive`, `fuzzy` (punctuation or spacing differs) or `none` |
| `time` | For voice: seconds into the recording (`start`, `end`) |

- **Lists** (`history`, `investigations`) have one entry per item in `items[]`, each with its own `source`.
- **Tables** (`medications`) have `items[]` rows whose `fields[]` are the cells.
- **Groups** (`vitals`) have `fields[]`.

The whole document also contains:
- `summary`: complete, required/filled counts, the paths in each status, and `sources_verified` / `sources_total`.
- `inputs[]`: every message, with speech `segments` and their timings.
- `record`: plain values, ready for another system.
- `notes`: anything that had no field.

---

## How it works

```
 you (text / mic / audio file)
   │
   ▼
 client/  Angular web app ── /api ──► server/  Node backend
                                       ├─ agent/detect.ts      1. which form? (AI, keyword backup)
                                       ├─ llm.ts               2. AI fills a JSON schema (Gemini / OpenAI / Claude)
                                       ├─ agent/provenance.ts  3. find each quote: span, match, audio time
                                       ├─ agent/normalize.ts   4. tidy types and formats
                                       ├─ agent/validate.ts    5. missing / invalid / to-confirm, next questions
                                       └─ agent/document.ts    6. the structured JSON with statuses and sources
```

Each AI provider is called in its strict **structured output** mode (JSON schema), so the answer is always valid JSON in the right shape.

### Project structure

```
Day2/
├── server/
│   ├── main.ts              HTTP server: serves the web app and /api
│   ├── config.ts            .env settings, provider choice
│   ├── llm.ts               the only file that calls an AI provider
│   ├── store.ts             saved records (data/records.json)
│   ├── schemas/             the two forms, defined once (fields, hints, questions, samples)
│   └── agent/               intake.ts (the pipeline), detect, provenance, normalize, validate, document
└── client/                  Angular 18 app (same structure as Day 1)
    └── src/app/
        ├── common/          models, services (intake, speech, api), header, sidebar, utils
        ├── pages/intake/    conversation, composer, record panel, field editors, form picker
        └── state-store/     NgRx: form definitions and saved records
```

### Adding a new form

Add a file in `server/schemas/` (copy `logistics.ts`), list its fields with hints and questions, and register it in `server/schemas/index.ts`. The AI schema, validation, follow-up questions, JSON document and web form are all generated from that definition. Any form-specific checks go in `agent/validate.ts`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "No valid gemini credentials" / "API key not valid" | The key in `Day2/.env` is wrong, expired or revoked. Create a new one at aistudio.google.com/apikey, paste it, and restart `npm start`. |
| "Gemini free-tier limit reached" | Wait a minute (per-minute limit) or until tomorrow (daily limit), or turn on billing in Google AI Studio. |
| Replies take 20–40 seconds | Normal on Gemini's free tier when it's busy; the agent retries automatically. |
| Mic does nothing / "Microphone access is blocked" | Allow the microphone from the lock icon in the address bar. Live dictation needs Chrome or Edge; in other browsers, Shift+click the mic to record and transcribe. |
| "Backend offline" in the header | `npm start` isn't running in the `Day2` folder. |
| "Port 3001 is already in use" | The app is already running, or set `UI_PORT=3002` in `.env`. |

## Limits

- **Medical records are documentation for a clinician to review.** The agent never makes up a diagnosis, dose or test, but every value must be checked before use.
- Audio times come from Gemini's transcription (approximate, phrase level) or from when your browser heard each phrase.
- Records are stored only on this computer.
