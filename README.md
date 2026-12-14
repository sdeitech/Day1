# Appointment Booking Agent

A chat agent that books clinic appointments.

- **Framework:** Microsoft Agent Framework (C#, open source)
- **AI model:** a free cloud model (GitHub Models, Google Gemini or Groq). Nothing to download.
- **Storage:** `appointments.json` file (no database)

## What it can do

- Show services (Consultation, Check-up, Follow-up)
- Show free 30-minute slots (Mon–Fri, 9:00–17:00)
- Book an appointment and give a Booking ID
- Find bookings by phone number
- Cancel a booking

## One-time setup: get a free key

Pick **one** provider. GitHub is the easiest if you already have a GitHub account.

| Provider | Where to get the key | AI_PROVIDER | Default model |
|---|---|---|---|
| GitHub Models | https://github.com/settings/personal-access-tokens → *Generate new token* (fine-grained) → under *Account permissions* set **Models: Read-only** | `github` | `openai/gpt-4.1-mini` |
| Google Gemini | https://aistudio.google.com/apikey → *Create API key* | `gemini` | `gemini-2.5-flash` |
| Groq | https://console.groq.com/keys → *Create API Key* | `groq` | `openai/gpt-oss-120b` |

All three are free within daily limits. Keep the key secret. Do not put it in code or commit it to git.

Save the key once (it is stored in your Windows user settings, not in the code):

```powershell
[Environment]::SetEnvironmentVariable("AI_API_KEY", "paste-your-key-here", "User")
[Environment]::SetEnvironmentVariable("AI_PROVIDER", "groq", "User")
```

## Run

```powershell
cd "C:\Users\navneet.kaur\Desktop\ai agentic\AppointmentAgent"
dotnet run
```

Then open **http://localhost:5080** in your browser. Press `Ctrl+C` in the window to stop.

The page has a chat on the left and the upcoming bookings on the right.
To use another port: `$env:APP_URL = "http://localhost:6000"`.

To use another model from the same provider:

```powershell
$env:AI_MODEL = "openai/gpt-4.1"
```

## Example chat

```
You: I want a check-up tomorrow afternoon
Agent: Tomorrow (Friday 2026-12-12) these afternoon slots are free: 13:00, 13:30, 14:00 ... Which time?
You: 14:00. My name is Ravi, phone 9876543210
Agent: Check-up for Ravi on 2026-12-12 at 14:00, phone 9876543210. Shall I book it?
You: yes
Agent: Booked. Your Booking ID is 3F9A1C.
```

## Common errors

- `AI_API_KEY is not set` – save the key with the command above.
- Build error "file is locked by AppointmentAgent" – the app is still running. Stop it with `Ctrl+C` first.
- `401` / `403` / `rejected the request` – the key is wrong, or (GitHub) the token does not have **Models: Read-only**.
- `429` – free daily limit reached. Wait, or switch provider.

## Files

- `Program.cs` – picks the provider, sets up the agent and the web server (`/api/chat`, `/api/appointments`)
- `wwwroot/index.html` – the chat web page
- `AppointmentStore.cs` – the tools the agent can call, and the JSON file storage
- `appointments.json` – created on the first booking (in the `bin` output folder)

## Change it

- Services, hours and slot length: top of `AppointmentStore.cs`
- How the agent talks: the `instructions` text in `Program.cs`
