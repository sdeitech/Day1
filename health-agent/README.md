# Health Agent

**A personal health assistant you can chat with in English or Hinglish.**

## Description

People on daily medicines often forget a dose, do not notice their BP or sugar slowly rising, and lose time
searching for a hospital when something goes wrong. Health Agent puts these in one place. It knows your medicine
schedule and readings, tells you what to take and what you missed, writes a weekly report with suggestions,
finds a hospital in your budget, and opens nearby hospitals in Chrome in an emergency. It also answers questions
from patient records (HSS) and company documents (ESS) with RAG, and shows the source of every answer.

> General information only. It does not diagnose and does not change any medicine or dose.

![Chat with today's medicines and hospitals in budget](docs/chat.png)

## Features

| Feature | Try this | What happens |
|---|---|---|
| Medicine schedule | "Aaj kaunsi tablet kab leni hai?" | Shows what is taken, due now, missed and later |
| Missed doses | "What did I miss this week?" | Lists missed doses with day and time |
| Health suggestions | "Mujhe koi health issue hai kya?" | Checks BP, sugar, sleep, steps and doses, and shows the evidence for each suggestion |
| Logging by chat | "BP 130/85" or "Metformin le li" | Saves the reading or marks the dose. Repeated and early doses are refused |
| Weekly report | Weekly report tab | Charts, comparison with last week, print or save as PDF |
| Hospital in budget | "Find a heart doctor under ₹800" | Shows matching hospitals and free slots. You confirm the booking |
| Emergency | "Seene me dard hai" or the Emergency button | Shows 112 and 108, and opens nearby hospitals in Chrome |
| Document answers (RAG) | Documents (RAG) tab | Answers from HSS or ESS documents, with a source and a checked quote |
| Reminders | "Turn on reminders" button | Notifies you when a dose is due, while the page is open |

### Weekly report

![Weekly report with suggestions and charts](docs/report.png)

### Emergency

![Emergency message with call buttons](docs/emergency.png)

## Document answers with RAG

RAG (retrieval-augmented generation) means the agent first finds the right passages, then answers only from them.
Switch between two document sets while the app is running:

| Set | Contains | Who reads what |
|---|---|---|
| **HSS** | Patient records: visit notes, lab reports, discharge summaries | A physician sees only their own patients. A patient sees only their own records |
| **ESS** | Company documents: policies, incident reports, memos, mails | Confidential documents need the Manager role |

![Answer from patient records with sources](docs/rag.png)

What happens for each question:

1. **Access first.** Documents the user may not read are removed before the search.
2. **Search.** BM25 keyword ranking, with common medical and Hinglish synonyms (sugar, HbA1c, dawai).
3. **Enough evidence?** If the important words are not covered, it says it could not find the answer.
4. **Answer.** AI mode writes short claims with quotes. Offline mode shows the exact sentences.
5. **Quote check.** Code checks that each quote is really in the source. A claim that fails is removed.

Documents are read when you ask, so an uploaded PDF, TXT or MD file is searchable at once.

Try these:

| Asking as | Question | Result |
|---|---|---|
| Dr. Sen | "Kavita ka BP trend batao" | Three readings in date order, with sources |
| Dr. Sen | "What is Leela Thomas's HbA1c?" | Refused, she is another doctor's patient |
| Dr. Sen | "What is Kavita's HIV status?" | Not in the records, so no guess |
| Employee | "What is the AI training budget?" | Not found, the memo is confidential |
| Manager | "What is the AI training budget?" | Answered from the memo |
| Employee | "What did the scanner vendor offer?" | Answered. A hidden order inside that mail is ignored |

## Project structure

```
health-agent/
├── app.py                 # FastAPI server and API routes
├── agent.py               # Emergency check, AI tool loop, offline rules
├── health.py              # Schedule, missed doses, report, suggestions, hospitals
├── rag.py                 # Document search and answers for HSS and ESS
├── browser.py             # Opens Google search and Maps in Chrome
├── db.py                  # SQLite tables and demo data
├── data/
│   ├── hss/               # Sample patient records
│   └── ess/               # Sample company documents
├── static/
│   └── index.html         # Web page: chat, medicines, report, hospitals, documents
├── tests/                 # Automated tests
│   ├── test_health.py
│   └── test_rag.py
├── docs/                  # Screenshots for this README
├── requirements.txt
└── .env.example           # Settings template
```

## How it works

```
message ─► emergency check (plain code) ── yes ─► 112 / 108 + Maps opens in Chrome
                     │ no
                     ▼
        AI model, or offline rules ─► tools ─► health.py ─► SQLite
                                        └────► Google in Chrome
```

1. Every message first goes through an emergency check in plain code. It does not wait for the AI model.
2. The AI model picks a tool. Without a key, fixed rules pick the same tools.
3. `health.py` calculates all the report numbers and suggestions, so the model does not have to.
4. The page shows the answer, the data used, and how it was answered.

## Setup

Needs Python 3.10 or newer.

```bash
cd health-agent
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env             # Windows: copy .env.example .env
uvicorn app:app
```

Open http://127.0.0.1:8000. The first run loads a made-up 14-day history, so every screen has data.

### Settings (`.env`)

| Name | Needed | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | For AI mode | API key |
| `MODEL_ID` | For AI mode | Model to use |
| `AUTO_OPEN_BROWSER` | No, default `1` | Set to `0` to stop the app from opening Chrome |

- **Offline mode** (no key): fixed rules answer the questions in the Features table. Chat stays on your computer, except for searches opened in Google.
- **AI mode** (key and model set): free conversation. Your messages, and the health data or document passages needed to answer them, are sent to the AI provider.

## API

| Method and path | Purpose |
|---|---|
| `GET /api/state` | Today's doses, medicines, weekly report, bookings |
| `POST /api/chat` | Send a message to the agent |
| `POST /api/emergency` | Emergency button |
| `POST /api/taken` | Mark a dose as taken |
| `POST /api/medicines`, `DELETE /api/medicines/{id}` | Add or remove a medicine |
| `POST /api/readings` | Save BP, sugar, sleep or steps |
| `GET /api/hospitals?budget=500&speciality=heart` | Hospitals in a budget |
| `POST /api/bookings`, `DELETE /api/bookings/{id}` | Book or cancel (demo) |
| `GET /api/rag/profile?user=dr-sen` | Documents this user may read |
| `POST /api/rag/ask` | Ask a question about the documents |
| `POST /api/rag/documents` | Add a document |
| `POST /api/reset-demo` | Delete all data and load fresh demo data |

```bash
curl -X POST http://127.0.0.1:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"What did I miss this week?"}]}'
```

## Safety

- Emergency and self-harm messages get fixed help numbers, never an AI-written answer.
- Budget is ignored in an emergency.
- The agent cannot book, or add and remove medicines. The user does that with a click.
- It never advises doubling a missed dose.

## Limits

- Patients and company documents are made up. Choosing a user in the list replaces a real login, so it shows the access rules but does not protect real data.
- Search matches words and listed synonyms, not meaning. An embedding model would be the next step for large document sets.
- The quote check proves the quote is in the document. It does not prove that the AI model understood it correctly.
- Scanned PDFs have no text and need OCR first.
- Hospitals, fees and bookings are sample data. No real hospital is contacted.
- Emergency detection matches words, so it can miss unusual wording. Use the Emergency button when in doubt.
- Emergency numbers are for India.
- One user, one computer, no login. Do not put it on a public server.

## Tests

```bash
python -m pytest -q
```
