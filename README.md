# Booking agent: .NET 8 + Angular 14

A general-purpose chat assistant that can also book clinic appointments and order flowers, plus a doctor screen where doctors manage their own availability. The AI model (Gemini free tier by default, or Claude) chooses the steps; **the server decides what is allowed**.

```
BookingAgent/            .NET 8 solution
  src/BookingAgent.Core            domain, repository interfaces, services, agent orchestrator, tools, guardrails
  src/BookingAgent.Infrastructure  EF Core (SQLite) repositories, Gemini and Anthropic client adapters
  src/BookingAgent.Api             controllers, JWT auth, rate limiting, error handling
  tests/BookingAgent.Tests         214 tests
booking-agent-ui/        Angular 14 UI: chat, sign-in, doctor schedule (116 tests)
booking_agent/           early Python console prototype, superseded by the .NET + Angular app (not maintained)
```

## What it can do

| For | Feature |
|---|---|
| Patients | Chat with the assistant: ask general questions, get plain-language health information (never a diagnosis or medicine advice), find doctors by specialty, name, clinic or area, see free times, book appointments, search flowers, order them, list their own bookings and orders |
| Patients | Every booking or order needs an explicit **Approve** click on a confirmation card |
| Doctors | Sign in as a doctor, set weekly working hours (several ranges per day, slot length 10-120 min), add days off, and see their upcoming bookings |

## Run

Backend (needs the .NET 8 SDK):

```bash
cd BookingAgent/src/BookingAgent.Api
dotnet user-secrets init
dotnet user-secrets set "Jwt:Key" "<any random string, 32+ characters>"
dotnet user-secrets set "Gemini:ApiKey" "<free key from https://aistudio.google.com/apikey>"   # or env GEMINI_API_KEY
# To use Claude instead: set "Ai:Provider" to "Anthropic" and run: dotnet user-secrets set "Anthropic:ApiKey" "<key>"  (or ant auth login)
dotnet run --launch-profile http                              # http://localhost:5213 (Development)
```

Always start the API from `BookingAgent/src/BookingAgent.Api`: the SQLite file `bookingagent.db` is created relative to the working directory.

Frontend (Node 14+, Angular CLI 14):

```bash
cd booking-agent-ui
npm install
npm start                                                     # http://localhost:4200
```

Sign in with any name (development-only login). To try the doctor side, tick **I'm a doctor** on the sign-in screen and pick a demo doctor.
Try: "Book a cardiologist tomorrow morning", "Send roses to my wife on Friday", "Tell me the symptoms of dengue", or as a doctor: set Monday 09:00-12:00 and watch the free times change in chat.

Tests:

```bash
cd BookingAgent && dotnet test                                # 214 tests
cd booking-agent-ui && npx ng test --watch=false --browsers=ChromeHeadless      # 116 tests
cd booking-agent-ui && npx ng build --configuration production
```

## How a booking stays safe

1. The model can only *request* `book_appointment` / `order_flowers`. The server validates it and shows a confirmation card with the price taken from the catalog.
2. Nothing runs until the signed-in user presses Approve. Approval is claimed atomically (double click or second tab gets 409) and re-validates price and availability.
3. Database unique indexes make double-booking and duplicate orders impossible even under concurrent requests.

## Doctor availability

- **Who is a doctor** is decided by the `DoctorAccounts` table (one account per doctor, one doctor per account), checked on every call. Nothing in a request body, URL or token claim can pick a different doctor, and a patient gets 403 on every doctor endpoint.
- **Schedule model:** a doctor with no saved schedule uses the clinic default grid (`Clinic:SlotTimes`, Monday-Friday). Saving creates their own weekly hours; an empty list means "not taking appointments". One shared `SlotCalculator` produces the times, so booking, the free-times list and the conflict check can never disagree.
- **Edits cannot overwrite each other:** every save carries the version it was based on; a stale save returns 409 `SCHEDULE_CHANGED` and nothing is written. A database concurrency token backs this up.
- **Existing bookings are never stranded:** a change to hours or days off that would leave a confirmed future booking outside availability is refused with 409 `SCHEDULE_HAS_BOOKINGS`, listing the affected booking references. (There is no cancel/reschedule feature yet, so the doctor must resolve those first.)
- **No race between a patient and a doctor:** booking and schedule changes for one doctor are serialised by a per-doctor lock (single server only, see limits).
- **Validation (server side, the UI repeats it):** times are `HH:mm` on 5-minute boundaries, end after start, each range at least one slot long, at most 4 ranges per day without overlap, slot length in {10,15,20,30,45,60,90,120}, days off start today or later, at most 90 days each and a year ahead, at most 50 upcoming periods, notes at most 200 characters with control characters removed.
- **Privacy:** a doctor sees only their own bookings, and only reference, time and reason, never the patient's identity.

| Endpoint (all need a token and a doctor account) | Purpose |
|---|---|
| `GET /api/doctor/me` | the doctor profile |
| `GET /api/doctor/schedule` / `PUT /api/doctor/schedule` | read / replace the weekly hours (send `expectedVersion`) |
| `POST /api/doctor/time-off` / `DELETE /api/doctor/time-off/{id}` | add / remove days off |
| `GET /api/doctor/appointments` | upcoming bookings of this doctor |

Development only: `POST /api/auth/dev-login` accepts an optional `doctorId`, and `GET /api/auth/dev-doctors` lists the demo doctors. Both return 404 outside Development.

## Guardrails (all enforced in code, not only in the prompt)

| Guardrail | Where |
|---|---|
| Emergency wording (English/Arabic) gets emergency guidance, the model is never called, nothing is booked | `EmergencyGuardrail` |
| The assistant can't claim a booking/order or quote a reference the tools didn't produce | `OutputGuardrail` |
| Invisible/bidi/control characters stripped; length capped | `InputSanitizer`, `AgentOptions` |
| Approval gate on every state-changing tool; nothing else can change state | `ICommitTool`, orchestrator |
| User identity from the JWT only; tools have no user/price parameters | `ToolContext`, tool schemas |
| Ownership checks on conversations and actions (404, no leak) | orchestrator |
| Hourly cap on booking/order requests, max upcoming appointments, no double-booking one person, order value cap, vague-address rejection | `AgentOptions`, `ClinicOptions`, `FlowerShopOptions` |
| Doctor-only endpoints, optimistic concurrency, no stranded bookings, per-doctor lock | `DoctorScheduleService`, `InProcessDoctorLock` |
| Per-user API rate limits (30/min chat, 120/min doctor screens), security headers, typed error responses with no internals | `Program.cs`, `GlobalExceptionHandler` |
| Prompt-injection text can't skip approval | structural (tests prove it) |

Two behaviours are **prompt rules, not code**, so a model can occasionally ignore them: health answers must come with doctors from the search tool, and must not recommend medicines. Doctor names are still enforced by the tools (the model can only name doctors the search returned).

## Credentials and secrets

- **Nothing secret is stored in the project.** API keys and the JWT signing key live in `dotnet user-secrets` (`%APPDATA%\Microsoft\UserSecrets\<id>\secrets.json` on Windows, outside the repo) or environment variables. `appsettings.json` contains no secrets.
- `.gitignore` (repo root and `BookingAgent/`) excludes `.env*`, `secrets.json`, `appsettings.*.local.json`, keys/certificates (`*.pem`, `*.pfx`, `*.key`), the SQLite database files (they hold chats, addresses and bookings), logs and build output. `.gitattributes` keeps the hook scripts on LF line endings.
- **Scanner (local only, the `scripts/` folder is not pushed):** `bash scripts/check-secrets.sh` looks for Google/Anthropic/OpenAI/AWS/GitHub/Slack key formats, private keys, JWTs and hard-coded `password = "..."` style assignments, and flags database files. It scans what git would commit, or all files when there is no repository yet. It exits 1 if anything is found.
- **Pre-commit hook (local only):** enable it on your machine with `git config core.hooksPath scripts/hooks`; it runs the scanner on staged files and blocks the commit.
- The scanner cannot prove a repository is clean (unknown formats, encrypted blobs), so **rotate any key that was ever pasted into a chat, a ticket or a file**.

## Development database

SQLite with `EnsureCreated` for the demo. `DevSchemaSync` (Development only) adds any tables or indexes an older demo database is missing, without altering or deleting existing data. It cannot add a column to an existing table; use EF Core migrations for that and for every real environment.
Demo data (18 fictional doctors in Hingaghat, Wardha and Nagpur, 12 bouquets, and one `dev-doctor-{id}` account per doctor) is seeded in Development only. The clinic names are invented, not real clinics. Seeding adds only what is missing, so it never wipes your bookings.

## Not done / known limits

- **Live model coverage:** the Gemini path was exercised by hand against the real API (chat, tool use, bookings, orders, health questions) but there is no automated live test, and the free tier has low rate limits that Google can change. The Anthropic adapter only compiled against its SDK; it has never been run with a real key.
- Development login only. Production needs a real identity provider that maps identities to `DoctorAccounts` rows (there is no admin screen for that).
- SQLite for the demo. Production needs SQL Server with migrations (none are written).
- Single-instance locking (`InProcessConversationLock`, `InProcessDoctorLock`). Multiple servers need a distributed lock or database-level transactions behind the same interfaces.
- No cancel/reschedule for patients or doctors, so a doctor cannot free a stranded booking from the app, no real payments, no Arabic UI translation yet.
- An approved action that crashes mid-execution stays `Executing` for manual review; it is never auto-retried.
- Emergency detection is keyword-based (high recall, some false positives); the prompt covers wording it misses.
- The medical information comes from the model's general knowledge and has not been reviewed by a clinician.
- Chat history is stored unencrypted and messages are sent to the model provider; do not use real patient data with a free-tier key.
