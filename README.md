# Patient Appointment Booking Agent

A local Flask application for collecting appointment details in a chat interface. It uses deterministic validation and confirmation, SQLite for appointment records and slot availability, a small scikit-learn intent classifier, and optional Gemini-assisted field extraction. Gemini and the classifier do not confirm or save bookings.

## Architecture

- `app.py` exposes the web page and JSON APIs.
- `agent.py` manages the conversation, field extraction, and explicit confirmation state machine. Extracts are validated locally; if Gemini is unavailable, local pattern extraction remains available.
- `intent_classifier.py` trains a compact TF-IDF/logistic-regression classifier on example utterances for the supported intents.
- `validation.py` validates and normalizes patient-provided details.
- `database.py` stores confirmed bookings in SQLite and enforces active slot uniqueness. The agent checks availability before presenting the summary and again when confirming.
- `templates/` and `static/` provide the responsive chat UI; Gemini credentials are never sent to the browser.

Conversation state is held in the Flask process memory, while confirmed appointments persist in SQLite. This keeps unconfirmed patient details out of the database. Run one Flask process for this local demo; a multi-worker deployment should replace in-memory conversation storage with a shared, access-controlled session store and add appropriate authentication, retention, and privacy controls.

## Run locally

Requires Python 3.10 or later.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python app.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000). Gemini is optional. To enable it, set `GEMINI_API_KEY` and `GEMINI_MODEL` in `.env`; when enabled, the conversation message being parsed is sent to Google's Gemini API. Without the key, local extraction is used. Do not commit `.env`. For a public deployment, set a strong `FLASK_SECRET_KEY`, use HTTPS, add authentication and rate limiting, and define an appropriate patient-data retention policy.

To run tests:

```powershell
python -m pytest
```

## API

- `POST /api/conversations` — start a conversation.
- `POST /api/conversations/<id>/messages` — process a patient message.
- `POST /api/conversations/<id>/edit` — switch the current summary to edit mode.
- `POST /api/conversations/<id>/confirm` — explicitly confirm and save the complete appointment.
- `POST /api/conversations/<id>/cancel` — cancel an unconfirmed draft.
- `POST /api/availability` — validate details and check an appointment slot.
- `GET /api/appointments/<appointment_id>` — retrieve booking details.
- `POST /api/appointments/<appointment_id>/cancel` — cancel an active saved booking.

The summary and confirmation step are mandatory. A booking is reported as successful only after SQLite returns a saved appointment ID. No medical diagnosis or treatment advice is provided.
