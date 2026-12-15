# Clinical conversation extractor

Turns a doctor–patient conversation (text or voice) into a structured JSON record.
Values must be **explicitly stated**: anything derived, assumed or guessed is dropped and flagged,
and a record missing a mandatory field is **rejected**.

## Pipeline
```
text | audio ──(faster-whisper, local)──► transcript
  → gate.py       reject empty / too short / garbled input (no LLM call)
  → llm.py        Claude + JSON-schema structured output: value, status, verbatim evidence per field
  → grounding.py  code checks each "extracted" value: quote really in transcript, numbers present,
                  sex stated with an explicit word (not Mr/Mrs), dates with day+month+year
  → policy.py     extracted → keep · inferred → null + flag · missing → null; mandatory checks
  → schema.py     strict Pydantic validation (types, ranges, systolic > diastolic, ISO date)
  → ACCEPTED | REJECTED  (+ reasons, provenance, flags)
```
Mandatory: `patient_name, patient_id, age, sex, chief_complaint, duration`, and for each medication `name, dose, frequency`.

## Setup
```bash
cd ~/clinical_extractor
.venv/bin/pip install -r requirements.txt          # voice: requirements-voice.txt
```

Pick a model backend with `--backend`:

| Backend | Needs | Speed | Notes |
|---|---|---|---|
| `groq` | free key: https://console.groq.com/keys → `export GROQ_API_KEY=...` | seconds | `openai/gpt-oss-120b`, strict JSON schema. Conversation text is sent to Groq. |
| `ollama` | Ollama running locally with `mistral` | ~10 min/sample on CPU | Fully offline, less accurate |
| `claude` (default) | Anthropic Console key → `export ANTHROPIC_API_KEY=...` (or `ant auth login`) | seconds | Most accurate, paid |

## Run
```bash
.venv/bin/python cli.py samples/conv_complete.txt --backend groq   # → ACCEPTED
.venv/bin/python cli.py samples/conv_missing_fields.txt    # → REJECTED (no id/age/sex, med without dose)
.venv/bin/python cli.py samples/conv_inference_trap.txt    # → REJECTED (age/sex only inferable)
.venv/bin/python cli.py samples/conv_malformed.txt         # → REJECTED (not clinical)
.venv/bin/python cli.py samples/conv_garbled.txt           # → REJECTED (gate, no API call)
.venv/bin/python cli.py --audio visit.wav --out result.json
```
Exit code: 0 accepted, 2 rejected, 1 error.

Add `--backend groq` (or `export EXTRACTOR_BACKEND=groq`) to each command.

Settings (env): `GROQ_MODEL` (default `openai/gpt-oss-120b`), `OLLAMA_MODEL` (default `mistral`), `CLAUDE_MODEL` (default `claude-opus-5-5`), `CLAUDE_EFFORT` (default `high`),
`CLAUDE_FALLBACKS=0` to turn off server-side refusal fallbacks, `WHISPER_MODEL` (default `small`).

## Web UI (localhost)
```bash
.venv/bin/python server.py          # open http://127.0.0.1:8000
```
Paste a conversation (or click a sample), pick the model, and click **Run extraction**. The page shows:
- **Decision**: ACCEPTED / REJECTED with reasons.
- **Pipeline trace**: every step the input went through (input → gate → AI extraction → clinical check →
  grounding → policy → schema validation → decision), with pass/fail and timing.
- **Data elements**: each field's value, state (extracted / inferred / missing), what the model claimed
  and why the code changed it, plus the evidence quote.
- **Source trace**: the conversation with each piece of evidence highlighted. Click a field to jump to its
  source, or click a highlight to see which fields came from it.

The server listens on 127.0.0.1 only.

## Output
```json
{
  "status": "ACCEPTED | REJECTED",
  "reasons": ["mandatory field 'age' is inferred", "..."],
  "record": { "patient_name": "...", "age": 52, "vitals": {...}, "medications": [...], ... },
  "provenance": { "age": {"status": "extracted", "evidence": "I'm 52 years old", "span": [151, 167], "value": 52, "claimed_by_model": "extracted"}, ... },
  "trace": [ {"step": "input_gate", "status": "pass", "detail": "...", "ms": 0.2}, ... ],
  "flags": [ {"field": "sex", "candidate": "male", "reason": "downgraded: sex not explicitly stated ..."} ],
  "meta": { "source": "text", "model": "claude-opus-5-5" }
}
```

## Tests
```bash
.venv/bin/python -m pytest -q     # uses a fake LLM; no API key needed
```
