# Clinic Booking Agent

A chat assistant that books, lists, reschedules and cancels clinic appointments.
Claude (`claude-opus-5-5`) decides which tools to call; Python code enforces the rules.

## Files

| File | Purpose |
|---|---|
| `clinic_db.ts` | SQLite schema, seed doctors, booking rules (working hours, no double booking, no past slots, patients can only touch their own appointments) |
| `tools.ts` | The 8 tools Claude can call (strict JSON schemas) and the dispatcher |
| `server.ts` + `public/index.html` | Web chat (GUI): one conversation per browser tab, Confirm/Cancel card before any change to the schedule |
| `agent.ts` | The agent loop and terminal chat; asks you to approve every change to the schedule |
| `clinic.test.ts` | Offline tests (no API calls) |

## Run

Needs Node.js 24.2 or newer (uses the built-in `node:sqlite` and runs `.ts` files directly).

```bash
npm install
ant auth login          # or: export ANTHROPIC_API_KEY=...
npm start               # web GUI at http://localhost:3000
npm run cli             # or: chat in the terminal
```

The web server listens on this computer only (127.0.0.1). Set `PORT` to change the port.

Tests: `npm test` · Type check: `npm run typecheck`

## Example

```
You: I need to see a heart doctor next Monday, my number is 9876543210
Assistant: I don't see you registered yet. What's your full name and date of birth?
...
Assistant: Dr. Vikram Singh has 10:00, 10:30 and 11:00 on Mon 2026-12-14. Which works?
You: 10:30 please
Assistant: Booking Dr. Vikram Singh, Mon 2026-12-14 at 10:30 for a heart check-up. Confirm?
You: yes
  [approval needed] book_appointment {...}
  Allow? [y/N] y
Assistant: Done! Appointment #1 is booked.
```

## Customising

- Doctors and hours: edit `SEED_DOCTORS` in `clinic_db.ts` (delete `clinic.db` to reseed).
- Clinic name, tone, emergency number: edit `SYSTEM_PROMPT` in `agent.ts`.
- Remove the operator approval step (e.g. a patient-facing web chat): pass `() => true` as the
  `approve` argument of `ClinicAgent`; the agent still asks the patient to confirm in the chat.
- To put it behind a web API or WhatsApp/SMS, keep one `ClinicAgent` per conversation and call `await agent.send(text)`.

## Before using with real patients

This stores names, phone numbers, dates of birth and visit reasons. That is health data in most
jurisdictions (HIPAA, GDPR, India's DPDP Act). Check your data-processing agreement with Anthropic,
encrypt/secure the database, and add proper patient identity verification (e.g. an OTP to the phone)
before going live; a phone number alone is not proof of identity.
