# CityCare Voice Receptionist

An AI voice receptionist for a clinic. Patients speak in the browser. The backend transcribes the speech, works out what they need with an LLM and function calling, checks **real** availability in PostgreSQL, books, reschedules or cancels appointments, and answers out loud.

```
Patient voice ─► React (AudioWorklet + VAD, 16 kHz PCM) ─WS─► FastAPI
   ─► STT (Gemini flash-lite) ─► Agent (Gemini LLM + tools) ─► services ─► PostgreSQL
   ◄─ TTS (Gemini TTS, WAV; browser voice fallback) ◄─ reply ◄────────────────────────────────┘
                                   Redis: live session state, turn locks, rate limits
```

## Quick start

Prerequisites: Python 3.12, Node 20+, PostgreSQL and Redis running locally.

```bash
# 1. Configure: edit .env in the project root (copy from .env.example) and set GEMINI_API_KEY
# 2. Backend
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/alembic upgrade head          # creates the DB_SCHEMA schema + tables
.venv/bin/python -m scripts.seed        # clinic, specialties, doctors, weekly schedules -> slots
.venv/bin/uvicorn app.main:app --reload --port 8000
# 3. Frontend (new terminal)
cd frontend && npm install && npm run dev   # http://localhost:5173 (proxies /api + WS to :8000)
# Tests (uses a separate clinic_voice_test schema and Redis DB 15)
cd backend && .venv/bin/python -m pytest
```

All tables live in the `clinic_voice` Postgres schema (`DB_SCHEMA`), so they never collide with other applications that share the database.

## Project layout

```
backend/
  app/
    core/          config (env), logging (PII masking), security (session tokens, staff key), errors, time utils
    db/            async SQLAlchemy engine bound to DB_SCHEMA
    models/        ORM models: clinics, specialties, doctors, doctor_availability, appointment_slots,
                   patients, appointments, appointment_audit_history, conversation_sessions, conversation_messages
    services/      business logic: slot generation + availability, patients, appointments (atomic),
                   audit, conversations/retention, voice pipeline, maintenance jobs
    ai/
      providers/   LLM / STT / TTS interfaces + OpenAI implementations + registry (swap via *_PROVIDER)
      prompts/     receptionist system prompt
      tools.py     function-calling tool specs + server-side executor (enforces all rules)
      agent.py     turn orchestration (tool loop, fillers, persistence)
      safety.py    emergency detection
    sessions/      Redis session state + store
    api/routes/    catalog, appointments (staff), voice (REST + WebSocket), health
  migrations/      Alembic
  scripts/seed.py  idempotent catalogue seed
  tests/           end-to-end conversation, concurrency, API + WebSocket tests
frontend/src/
  lib/audio/       micCapture (AudioWorklet, resampler, VAD, barge-in), player (gapless ordered playback)
  hooks/           useVoiceAgent: WebSocket protocol, reconnection, state machine
  components/      Header, Welcome (consent), VoicePanel (orb + waveform + controls), Transcript, BookingCard, Banners
```

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/voice/session` | – (rate limited, consent required) | Start a conversation → session token |
| POST | `/api/voice/message` | `X-Session-Token` | One turn: multipart `audio` or JSON `{text}` → transcript, reply, base64 audio |
| WS | `/api/voice/stream` | first message `{type:"auth", token}` | Real-time streaming (protocol documented in `api/routes/voice.py`) |
| POST | `/api/voice/session/end` | `X-Session-Token` | End conversation |
| GET | `/api/voice/handovers` | Staff bearer | Human-receptionist queue with transcripts |
| GET | `/api/clinic`, `/api/specialties`, `/api/doctors?specialty=`, `/api/doctors/availability?date=&specialty=&doctor_id=&time_preference=` | public | Catalogue + live availability |
| POST | `/api/appointments` | Staff bearer | Book (`slot_id`, `patient`) |
| GET | `/api/appointments/{APT-xxxxx}` | Staff bearer | Details |
| PATCH | `/api/appointments/{id}/reschedule` / `/cancel` | Staff bearer | Change |
| GET | `/api/health` | – | DB / Redis / AI config status |

Errors always look like `{"error": {"code", "message", "details"}}`. Interactive docs: http://localhost:8000/docs

## How the guarantees are enforced (server-side, not by the prompt)

- **No double booking.** The slot is claimed with a conditional `UPDATE … WHERE status='AVAILABLE'` inside a transaction. The patient row is locked to block overlapping bookings, and a partial unique index (`slot_id WHERE status='BOOKED'`) is the final guard. A test runs two bookings of the same slot at the same time.
- **No fake success.** The agent only learns an appointment ID from a committed database row. The prompt forbids claiming success unless a tool returned `booked`, `cancelled` or `rescheduled`.
- **Explicit confirmation.** Book, reschedule and cancel are two-step. `confirm=false` stages the action. `confirm=true` only runs if the same action was staged in an **earlier** patient turn, so the model cannot stage and confirm in one step.
- **Identity.** Existing appointments need phone + name verification (`get_patient_details`), limited to 3 attempts. The patient ID always comes from the verified session, never from LLM arguments. Another patient's appointment looks exactly like "not found".
- **Emergencies** are detected before the LLM runs. The patient is told to call the clinic's emergency number and the session is flagged.
- **Handover** sets the session to `HANDED_OVER`. Staff see it in `/api/voice/handovers` with the transcript.
- **Privacy.** Consent is captured per session. Audio is never stored. Transcripts are kept only with consent and purged after `TRANSCRIPT_RETENTION_DAYS`. Phone numbers are masked in logs. API keys stay on the server.
- **Audit.** Every create, reschedule and cancel writes `appointment_audit_history` (actor, session, before/after) in the same transaction.

## Configuration (.env)

`DATABASE_URL`, `DB_SCHEMA`, `REDIS_URL`, `SECRET_KEY`, `STAFF_API_KEY`, `CORS_ORIGINS`, `GEMINI_API_KEY` / `OPENAI_API_KEY`, `GEMINI_THINKING_LEVEL`, `TTS_CHUNK_CHARS`,
`LLM_PROVIDER/LLM_MODEL/LLM_BASE_URL`, `STT_PROVIDER/STT_MODEL`, `TTS_PROVIDER/TTS_MODEL/TTS_VOICE`, `CLINIC_CODE`,
`SLOT_HORIZON_DAYS`, `MIN_BOOKING_LEAD_MINUTES`, `TRANSCRIPT_RETENTION_DAYS`, `RATE_LIMIT_PER_MINUTE`. See `backend/app/core/config.py`.

To add a provider, implement the protocol in `ai/providers/base.py`, register it in `factory.py`, and set `*_PROVIDER`. Any OpenAI-compatible endpoint works through `*_BASE_URL` alone.

To add doctors or clinics, insert rows into `doctors` / `doctor_availability` (or extend `scripts/seed.py`). Slots are generated every hour for `SLOT_HORIZON_DAYS` ahead. To block a slot, set `appointment_slots.status = 'BLOCKED'`.

## AI providers & quotas

The defaults use **Google Gemini** for all three stages: `gemini-3.5-flash-lite` (LLM), `gemini-3.1-flash-lite` (STT) and `gemini-3.8-flash-lite-tts` (voice `Kore`). Each stage uses a different model, so each has its own per-model rate limit. OpenAI is still supported: set `*_PROVIDER='openai'` and `OPENAI_API_KEY`.

On the Gemini **free tier** each model allows only about 5 requests per minute. A voice turn needs 1–3 LLM calls plus one STT and one TTS call, so free-tier conversations will be slow at times. The backend retries rate-limited calls with a bounded wait. If TTS is still unavailable, the server sends `tts_unavailable` and the browser speaks the reply with its built-in voice, so the call never goes silent. For production, use a paid Gemini tier.
