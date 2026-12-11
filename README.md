# Day 1 – Interactive Booking Agent (Clinic + Florist)

AI Training, Day 1 use case. One conversational agent handles both:
- **CityCare Clinic**: patient appointment bookings
- **Petal & Stem Florist**: flower order bookings

## How it works
An agent is a **brain** (intelligence) plus a **body** (tools).

```
User message
   │
   ▼
[INTELLIGENCE]   nlu.py: an LLM reads the message and returns structured JSON
   │             {intent, date, time, specialty, reason, flowers, window, name, phone…}
   │             (offline keyword rules if no LLM is available)
   ▼
[DETERMINISTIC]  rule_brain.py: what's still missing? → ask a follow-up question
   │             doctor off that day? → offer the next available days
   │             all details present? → show a summary and ask for "yes"
   ▼
[EXECUTION]      tools.py → SQLite database (check availability, book, look up)
```
The LLM only *understands*. It never books anything. Decisions and actions stay in
deterministic code, so the agent can't invent a doctor, a price or a booking.

### Brain modes (`BRAIN` in `.env`)
| Mode | What happens |
|---|---|
| `hybrid` (default) | The LLM understands, the rules decide, the tools execute. Uses Claude if `ANTHROPIC_API_KEY` is set, else Gemini if `GEMINI_API_KEY` is set, else Ollama if it's running, else offline keyword rules |
| `rules` | Offline keyword understanding only: no LLM, no internet, no key |
| `ollama` | The LLM runs the whole tool-calling loop itself (needs Ollama) |

If the LLM fails mid-conversation (network, timeout), that message falls back to the offline rules, so the chat never breaks.
The web UI's Agent Inspector shows which layer understood each message.

### Built-in handling
- **Feelings and symptoms:** "I feel terrible" → General Physician, an empathetic reply, and the next available days.
- **Feelings vs illness:** "I'm feeling sad / low / stressed" is not treated as illness. The agent asks
  whether flowers or a doctor would help. If flowers: it suggests mood-lifting flowers and a cheerful card
  message ("yes" uses it). Self-harm words get help numbers (Tele-MANAS 14416, 112), never a booking.
- **Emergencies:** "chest pain, can't breathe" → advice to call 112 or 108 instead of booking (human in the loop).
- **Identity and off-topic:** "who are you", "what's the weather" → a short answer, then back to the booking.
- **Questions about the businesses:** "where is her clinic?", "what is the fee?", "how much are roses?" are answered from the business facts in `db.py` (`BUSINESS_INFO`, doctors, flower catalog), then the agent returns to the booking. The LLM is told never to invent facts. The address, phone and fees are demo data: edit `BUSINESS_INFO` for real ones.
- **Real places near you:** set your location (web UI sidebar: type your area or click *Use my current
  location*; terminal: say "I'm in Vijay Nagar, Indore" or set `LOCATION` in `.env`). The agent then lists
  real clinics of the right specialty, or real florists, from OpenStreetMap with distance, phone and opening
  hours. Pick one and the booking uses that clinic's real opening hours. **Bookings stay demo-only:**
  they're saved in the local database and nothing is sent to the business. The final message gives their
  real phone number to book for real. Say "demo" to use the made-up CityCare / Petal & Stem instead.
  Your location (typed text or coordinates) is sent to OpenStreetMap's Nominatim service to look it up.
- **Picking from options:** "the first one", "earliest", "9-12", "evening", "at 4".

### Tools (`tools.py`)
| Business | Tool | Purpose |
|---|---|---|
| Clinic | `list_doctors` | Doctors, specialties and working days |
| Clinic | `get_available_slots` | Free times for a doctor on a date |
| Clinic | `book_appointment` | Saves the appointment and returns its ID |
| Florist | `list_flowers` | Catalog with prices (INR) and stock |
| Florist | `check_delivery_slots` | Delivery windows still free on a date |
| Florist | `place_order` | Checks stock, saves the order, returns its ID and total |
| Shared | `get_booking` | Looks up an appointment or order by ID |

The tools enforce the business rules themselves: no past dates, doctor working days, no double booking, stock limits, delivery capacity.

## Files
| File | What it does |
|---|---|
| `agent.py` | Picks the brain, runs the agent loop (LLM mode), terminal chat |
| `places.py` | Real nearby places from OpenStreetMap (geocoding + place search, no key) |
| `nlu.py` | LLM understanding layer: prompt, JSON schema, Claude / Gemini / Ollama providers |
| `rule_brain.py` | Deterministic flow (slots, follow-ups, confirmation) and the offline keyword fallback |
| `tools.py` | Tool functions and the JSON schemas the LLM sees |
| `db.py` | SQLite schema and seed data (doctors, flowers, slots) |
| `app.py` | Streamlit web chat: liquid-glass UI, live Agent Inspector (detected intent, collected and missing details), clickable examples, tool-call log |
| `ui_theme.py` | Liquid-glass CSS and the pointer-tracking effects |

## Run
```powershell
python db.py                 # create or reset bookings.db
python agent.py              # terminal chat (standard library only, no pip needed)
```
Web UI:
```powershell
pip install -r requirements.txt
streamlit run app.py         # http://localhost:8501
```
Optional settings go in `.env` (see `.env.example`): `BRAIN`, `LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `MODEL`, `OLLAMA_URL`.
`.env` is read automatically (no extra packages) and is git-ignored, so keys never get committed.

## Try it
| Scenario | Say |
|---|---|
| Clinic, everything in one message | `I have a toothache, need to see someone tomorrow morning` |
| Florist | `send 12 red roses to my mom on friday` |
| Unclear request | `I want to book something` |
| Pick from a list | `the first one`, `9-12`, `earliest please` |
| Change before confirming | `no` → `make it 10am` |
| Look up a booking | `check my appointment #1` |

## Roadmap
- [x] Intent detection, tools, follow-up questions, confirmation before booking
- [ ] Guardrails: identity ("who are you"), off-topic, medical emergencies, prompt injection, abuse
- [ ] Test suite for failure cases and unpredictable input
- [ ] Smarter understanding: typos, synonyms, corrections, Hinglish
- [ ] Cancel and reschedule
- [x] LLM understanding layer (hybrid), with offline fallback
- [ ] Deterministic / intelligence / execution breakdown doc
