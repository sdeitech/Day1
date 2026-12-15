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
