# Booking Agent POC (.NET 8 web) – Clinic + Florist

Chat in the browser with an AI agent that books clinic appointments and florist orders.
The right-hand panel shows every tool call the agent makes and every confirmed booking.

```
Browser (wwwroot/index.html)
   │  POST /api/chat {sessionId, domain, message}
   ▼
Program.cs (minimal API) ──► SessionStore ──► Agent (tool-use loop) ──► AnthropicClient ──► Claude
                                                  │
                                                  ▼
                                             BookingTools
                                             ├─ clinic : list_doctors · check_availability · book_appointment
                                             └─ florist: list_products · check_delivery_slots · place_order
                                                  │
                                                  ▼
                                             DataStore (in-memory; swap for EF Core / Calendly / ERP)
```

## Run in Visual Studio 2022 (17.8+)

1. Unzip, open `BookingAgent.sln`.
2. Add your Anthropic key – either:
   - Solution Explorer → right-click **BookingAgent** → **Manage User Secrets** → paste
     `{ "Anthropic:ApiKey": "sk-ant-..." }` (kept outside the repo), or
   - Command Prompt: `setx ANTHROPIC_API_KEY "sk-ant-..."`, then restart Visual Studio.
3. Press **F5**. The browser opens at http://localhost:5080.
4. Pick a runtime context (Auto / Clinic / Florist) and chat.
5. Tests: **Test ▸ Test Explorer ▸ Run All** (no API key needed).

CLI: `dotnet run --project BookingAgent` · `dotnet test`

Model is set in `appsettings.json` → `Anthropic:Model` (default `claude-sonnet-5-5`).

## Demo script

| Say | What to point out |
|---|---|
| "I want to book something" (Auto) | Agent detects the intent is unclear and asks: clinic or florist? |
| "Book me a dentist tomorrow" | Calls `list_doctors` + `check_availability`, then asks for name/phone in one message |
| "11 am, Amit, 9999999999" | Shows a summary and asks to confirm, with no booking yet |
| "yes" | Calls `book_appointment`; booking appears in the right panel |
| Book the same slot again | Tool returns an error and the agent offers another time |
| Switch to Florist → "birthday flowers to Pune on Monday" | Different toolset, same agent loop |

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/status` | Whether a key is configured + model name |
| POST | `/api/chat` | `{sessionId, domain, message}` → `{text, toolCalls[]}` |
| POST | `/api/reset` | Drop a session's conversation |
| GET | `/api/bookings` | All confirmed appointments and orders |

## POC limits

- Data and conversations are in memory and reset when the app restarts.
- No authentication; one conversation per browser tab.
