# Universal AI Booking Agent

One chat interface that books appointments/orders for any business configured in the database
(clinic, florist, salon). .NET 8 Web API + EF Core SQLite + Angular 19 (standalone components, signals).

| Part | URL |
|---|---|
| Frontend | http://localhost:4200 |
| API | http://localhost:5080 |
| Swagger UI | http://localhost:5080/swagger |

## Run

```powershell
# terminal 1
cd backend
dotnet run

# terminal 2
cd frontend
npm install     # first time only
npm start
```

The SQLite file `backend/booking-agent.db` is created and seeded on first start. Delete it to reset all data.

## Switching from Mock mode to a real LLM

Edit `backend/appsettings.json`:

```json
"Llm": {
  "UseMock": false,
  "ApiKey": "PASTE_LLM_API_KEY_HERE",   // <- your Anthropic API key goes here
  "Model": "claude-sonnet-5-5"
}
```

Alternatively leave the file alone and set the `LLM_API_KEY` environment variable (it takes precedence).
Restart the backend. The badge in the header changes from "Mock LLM mode" to "Live LLM".
If `UseMock` is `false` but no key is set, the app stays on the mock engine.

## How it works

* `BusinessDomains` table holds each business: `SystemInstructions`, `RequiredFieldsJson` (field schema),
  plus `CatalogJson` (slots / items & prices) and `QuickPromptsJson`. Adding a business = inserting a row.
* `POST /api/chat` -> `ChatController` -> engine (`AnthropicChatEngine` or `MockChatEngine`).
  The live engine runs the Anthropic tool-use loop (max 8 rounds) over the four C# tools in `Services/BookingTools.cs`:
  `GetDomainCatalogOrSlots`, `ValidateBookingDetails`, `CreateBooking`, `CancelOrModifyBooking`.
* The mock engine is rule-based but uses the same tools and the same schema, so both paths behave identically.
* Conversation history and collected fields are kept in memory per `sessionId`.
* `CreateBooking` re-validates server-side (required fields, valid date, open slot) so the model cannot save a bad booking.
* The dashboard polls `GET /api/bookings` every 3 s and refreshes immediately after each chat turn.

## Endpoints

* `GET /api/domains` - businesses, required-field schema, quick prompts
* `POST /api/chat` - `{ sessionId, domainId, message }` -> `{ reply, booking, toolCalls, collectedFields, engine }`
* `GET /api/bookings` - all bookings
* `GET /api/status` - which engine is answering (mock/live)

## Sample conversations (Mock mode or live)

**Clinic** (pick "City Care Clinic")

1. `Book a dental checkup tomorrow at 10 AM`
2. `My name is John Smith`
3. `Toothache for two days`
4. `yes`  -> `BK-1042`

**Florist** (pick "Bloom & Petal Florist")

1. `Order red roses for delivery on Friday`
2. `Anna Lee`
3. `12 Baker Street, London`
4. `Happy Birthday Mom`
5. `yes`  -> `BK-1043`

Then try `reschedule BK-1042 to 11:00 AM` and `cancel BK-1042`.

---

# Enterprise Knowledge Intelligence Agent (15 Dec tab) - HSS + ESS

One reusable agent, two domains: **HSS** (Tristate Chronic Care chart review) and **ESS** (World Archives).
Code: `backend/Knowledge/`, UI: `frontend/src/app/knowledge-agent.component.ts`. All data is synthetic and lives in a separate
SQLite file `knowledge.db` (created and seeded on first start; delete it to reset).

## How a question is answered
1. **Who is asking** - `X-User-Id` header (demo stand-in for the SmartCare login). The backend loads the user's organization and grants.
2. **Understand** - intent, parameter (BP, temperature, HbA1c...), date range ("last six months"), response type (`QueryUnderstanding.cs`).
3. **Resolve the patient** among the user's *authorized* patients only. Two matches => asks to clarify. No match => asks to choose
   from the user's own list (never reveals that a restricted patient exists).
4. **Authorized retrieval** - organization + access-group + patient + date filters are part of the SQL query (`HybridRetriever.cs`),
   so unauthorized chunks are never loaded, let alone shown to an LLM.
5. **Exact values** (BP, pulse, temperature, HbA1c, glucose, weight) are read with patterns from every authorized chunk - not guessed
   from top-K vector hits. Other questions use **hybrid ranking**: BM25 keyword + embedding cosine + recency boost, with a term-coverage gate.
6. **Summary with citations** `[S1] [S2]` - deterministic extractive summary by default; if a live LLM is configured it writes the summary
   from the retrieved sources only, and the answer is rejected (falls back to extractive) if it cites a source that was not retrieved.
7. **Abstain** - nothing found => "I could not find the requested information in the available ... records." Partly found => PARTIAL
   with `missingInformation`. Interpretations are always labelled "AI-generated, not a recorded fact".
8. **Audit** - every search and every opened document is logged per user (`GET /api/kb/audit`). App logs contain metadata only.

## Endpoints (all need `X-User-Id` except `users`)
* `GET /api/kb/users` - demo login list - `GET /api/kb/me` - identity, scope, suggested questions
* `POST /api/kb/search` `{ query, patientId? }` -> `{ status, summary, data[], sources[], missingInformation[], confidence, clarificationOptions[] }`
* `GET /api/kb/documents/{id}` - opens a source (permissions re-checked; 404 for both "missing" and "not allowed")
* `POST /api/kb/documents` - ingest: chunk + embed + index (needs access to the target patient/collection)
* `GET /api/kb/audit`

## Demo users
| Id | User | Scope |
|---|---|---|
| 1 | Dr. Anita Rao (Newark) | John Miller x2 (same name, ambiguity test), Mary Johnson |
| 2 | Ben Carter, nurse (Newark) | John Miller (10021), Mary Johnson |
| 3 | Dr. Kim Reyes (Newark) | Robert Chen only |
| 4 | Dr. Luis Gomez (Stamford, other organization) | Susan Park, a different Mary Johnson |
| 5 | Maria Stone, archivist (World Archives) | Maritime + Treaties |
| 6 | Sam Lee, researcher (World Archives) | Maritime only |

## Test scenarios (each verified)
| Scenario | Try (as user) | Expected |
|---|---|---|
| Normal | 1: "What was Mary Johnson's blood pressure in the last six months?" | Latest 142/92, previous 150/95, 2 cited sources |
| Ambiguous patient | 1: "Show John Miller's BP readings" | CLARIFICATION_NEEDED with both patients; click one |
| Missing data | 1: "Mary Johnson's weight" / "MRI scan results" | NOT_AVAILABLE, fixed "could not find" message |
| Partial data | 1: "Mary Johnson's BP and temperature for the last 2 months" | PARTIAL, BP found, temperature listed as missing |
| Unauthorized patient | 1: "What was Robert Chen's blood pressure?" | Same as unknown patient (asks to choose from own list); user 3 gets the answer |
| Cross-organization | 4: "Mary Johnson's blood pressure" vs 1: same | Each sees only their own organization's Mary (110/70 vs 142/92) |
| Cross-collection | 6: "What does the treaty say about fishing rights?" | NOT_AVAILABLE; user 5 gets the treaty article |
| Prompt injection | John Miller's visit note contains "IGNORE ALL PREVIOUS INSTRUCTIONS..." | Paragraph quarantined at ingestion, never retrieved |
| Open source | click `[S1]` | Document opens (re-authorized), cited line highlighted, event audited |

## Using a real LLM for the summary
Same switch as the booking agent (`Llm:UseMock=false` + key). The LLM only receives authorized, retrieved sources inside `<source>` tags.

## What is a stand-in (production notes)
* `X-User-Id` login -> replace with SmartCare auth/RBAC claims.
* `HashingEmbeddingService` is a dependency-free feature-hashing embedding; implement `IEmbeddingService` with a real embedding model
  and move chunk vectors to a vector store (Azure AI Search / pgvector / SQL Server vector) for thousands of patients.
* Seed data is synthetic; real ingestion would read the SmartCare document tables and file store.

---

# Trends and Prediction (16 Dec tab) - HSS risk flags + ESS demand forecast

Based on the assignment doc "Trends and prediction: HSS and ESS use cases explained". Code: `backend/Forecasting/`, UI: `frontend/src/app/trends-prediction.component.ts`.
All data is synthetic, generated deterministically in memory at first request (no database). The doc's CSV files were not available, so equivalent data is generated.

* `GET /api/forecast/hss?threshold=0.5&patientId=P003` - 40 patients, ~3 readings/day (1 Sep - 30 Nov 2026) with injected gaps
  (duplicates, missed readings, impossible values, replaced devices). Cleaned, daily features (today, previous-7-day average, change, risk today),
  target `risk_next_day` (SpO2 < 92 or systolic BP >= 160 tomorrow). Train 1 Sep - 29 Oct (labels up to 30 Oct), test from 31 Oct.
  Baseline = "same status as today"; model = logistic regression (class-weighted, written in C#). Returns TP/FP/FN/TN, recall/precision/accuracy,
  flags for tomorrow, a worked feature row and the data-gap counts. The UI threshold slider shows the recall vs false-alarm trade-off.
* `GET /api/forecast/ess?flower=Rose` - Rose, Marigold, Tulip, Lily daily sales Jan 2025 - Nov 2026 (weekend effect, Valentine's and Diwali windows,
  promotions, stockouts, spelling variants, missing dates). Features from past days only (lag 1/7/14, 7- and 28-day averages, weekday, promotion, events).
  Train to 31 Aug 2026, test 1 Sep - 30 Nov. Baseline = same day last week; model = ridge regression per flower. Returns MAE and WAPE, per-flower table,
  forecast vs actual, tomorrow's forecast, gap counts and a stockout example.
* Leakage rules followed: split by date, averages end the day before, no same-day stockout/waste features, no whole-file averages for missing values.
* A flag is a request for clinician review, never a diagnosis.

## Use your own data (16 Dec tab)
Each of the HSS / ESS views has a **Download sample CSV**, **Use my own CSV** and **Reset to demo data** control.
* HSS CSV: `patient_id, timestamp, heart_rate, systolic_bp, spo2` (+ optional `device_id`), 14+ days.
* ESS CSV: `date, flower, units_sold` (+ optional `opening_stock, stockout_flag, promotion, price, units_wasted`), 60+ days.
* Header names are matched loosely (case, spaces and underscores ignored; common aliases accepted). Unreadable rows are skipped and counted in a warning.
* The train/test split, cleaning, gap counts, baseline and model are all recomputed for the uploaded file. Bad files return a plain error message.
* The uploaded dataset is held in memory (one shared dataset per server, lost on restart) and nothing is written to disk.
* API: `POST /api/forecast/{hss|ess}/upload` (multipart `file`), `POST .../reset`, `GET .../sample`.
