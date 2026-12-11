# Appointment Booking Agent (C# / .NET 8)

A terminal chat assistant that books, reschedules, cancels and looks up appointments for your business.
Two AI providers are supported:

- **Gemini** (default): Google's API with your `GEMINI_API_KEY`
- **Claude** (`claude-opus-5-5`): the official Anthropic C# SDK

Set `Provider` in `booking-config.json` to choose one. The booking rules, storage and calendar invites are
the same for both.

Each booking is:

- saved to `data/appointments.json`
- written as a calendar invite, `data/invites/APT-xxxxxx.ics`. With `OpenInviteAfterChange: true` the
  invite opens in your default calendar app (Outlook, Windows Calendar) so you can add it with one click.
  For Google Calendar, go to Settings → Import and pick the `.ics` file.

Before anything is booked, moved or cancelled, the **app** shows the details and asks `[y/n]`. This check
is in the code, so it doesn't depend on the AI remembering to ask. A cancelled appointment's invite becomes
a cancellation, and opening it removes the event from your calendar.

## Quick start (Gemini)

1. Get a key at Google AI Studio (aistudio.google.com) and save it, once:

   ```powershell
   setx GEMINI_API_KEY "your-key-here"
   ```

2. Run it:

   ```powershell
   cd D:\AgentAI\AppointmentAgent
   dotnet run
   ```

Example:

```
You: Book a consultation on 2026-12-15 at 10:00 for Jane Doe, jane@example.com
  Confirm: Book Consultation on Tuesday 15 Dec 2026 at 10:00 for Jane Doe (jane@example.com)? [y/n] y
  [calendar invite saved: D:\AgentAI\AppointmentAgent\data\invites\APT-945255.ics]
Assistant: Your Consultation is booked for Tuesday, December 15, 2026 at 10:00. Your booking ID is APT-945255.
```

Type `exit` to quit. You can also type in Hindi or Hinglish: the assistant replies in the same language,
and `haan` / `ji` count as yes at the confirmation prompt.

## Switching to Claude

In `booking-config.json`, set `"Provider": "claude"`, and give it a Claude Console credential
(platform.claude.com, separate from claude.ai):

- browser sign-in: install the `ant` CLI (https://github.com/anthropics/anthropic-cli/releases) and run
  `ant auth login`, or
- an API key from https://platform.claude.com/keys/api-keys: `setx ANTHROPIC_API_KEY "sk-ant-..."`

> If you also use Claude Code and it warns that its own `/login` is expiring or has ended, run `/login`
> there first. Otherwise Claude Code can switch to this Console sign-in without asking, and that usage is
> billed to the Console organization.

## Settings (`booking-config.json`)

| Setting | Meaning |
|---|---|
| `Provider` | `"gemini"` or `"claude"` |
| `GeminiModel` | Gemini model id, default `gemini-3.5-flash-lite`. For better reasoning, try `gemini-4-hydrogen` or `gemini-3.8-flash` |
| `BusinessName`, `Location` | Shown to clients and written on invites |
| `OwnerName`, `OwnerEmail` | Organizer on the invite (optional) |
| `WorkingHours` | `"Monday": "09:00-17:00"`. Leave a day out to close it |
| `Services` | Name and length in minutes of each service |
| `SlotMinutes` | Gap between offered start times |
| `MinNoticeMinutes`, `MaxDaysAhead` | How soon and how far ahead clients can book |
| `OpenInviteAfterChange` | Open each `.ics` automatically (`true`/`false`) |

Times are local to this computer.

## Offline self-test

This checks the booking rules without calling any AI:

```powershell
dotnet run -- --selftest
```

## How it works

| File | What it does |
|---|---|
| `Program.cs` | Loads the config, picks the provider, runs the chat and the `[y/n]` confirmation |
| `GeminiAgent.cs` | Gemini chat loop over REST (`generateContent` with function calling). Retries temporary 429/503 errors |
| `ClaudeAgent.cs` | Claude chat loop with the Anthropic SDK (refusal fallback beta on, effort `Medium`) |
| `AgentCommon.cs` | Shared system prompt and helpers |
| `BookingTools.cs` | The five tools the AI can call: `check_availability`, `book_appointment`, `find_appointments`, `reschedule_appointment`, `cancel_appointment` |
| `BookingService.cs` | Booking rules and storage. The AI can't double-book or book outside your hours |
| `IcsWriter.cs` | Builds the `.ics` calendar invites |

## Troubleshooting

| Message | Fix |
|---|---|
| `GEMINI_API_KEY is not set` | Run the `setx` command above, then open a new terminal |
| `Gemini rejected the API key` | Create a new key in AI Studio and run `setx` again |
| `Gemini is busy` / `quota or rate limit reached` | Wait a minute and send the message again (free-tier keys have per-minute limits) |
| `model ... was not found` | Change `GeminiModel` in `booking-config.json` |
