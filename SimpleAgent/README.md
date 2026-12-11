# SD_Bot: Simple Agent (C# / ASP.NET Core Razor Pages)

A small chat agent that answers general questions, gives live weather (from Open-Meteo, free, no key needed), and takes bookings (kept in memory). It runs on **Google Gemini** (the default), **Sarvam AI** or **OpenAI**.

## Stack
- **.NET 9 Razor Pages** for the UI and hosting
- **Microsoft.Extensions.AI** (`IChatClient`): the agent only talks to this interface, so the LLM provider is a config setting
- **Official OpenAI .NET SDK** as the adapter for all three providers. Gemini and Sarvam both offer OpenAI-compatible chat APIs, so the same SDK points at their base URLs.

| Provider | `Agent:Provider` | Default model | Base URL | Key env var | Free option |
|---|---|---|---|---|---|
| Google Gemini | `Gemini` (default) | `gemini-3.8-flash` | `https://generativelanguage.googleapis.com/v1beta/openai/` | `GEMINI_API_KEY` | Free tier (rate-limited); key from aistudio.google.com/apikey |
| Sarvam AI | `Sarvam` | `sarvam-105b` | `https://api.sarvam.ai/v2` | `SARVAM_API_KEY` | ₹100 credit on signup |
| OpenAI | `OpenAI` | `gpt-5-mini` | (SDK default) | `OPENAI_API_KEY` | Prepaid credit is usually required |

You can override the model or base URL with `Agent:Model` and `Agent:Endpoint` in `appsettings.json`.

**When Gemini is overloaded or out of quota:** Gemini sometimes returns `503 UNAVAILABLE` ("model overloaded"). On the free tier it also returns `429 RESOURCE_EXHAUSTED` once a model's daily request limit is used up. That limit is small (about 20 requests a day for `gemini-3.8-flash`), and each model has its own. Two settings handle this:
- The SDK retries up to `Agent:MaxRetries` (3) times.
- After that, the app switches to `Agent:FallbackModel` (default `gemini-3.5-flash-lite`) and stays on it for 5 minutes before trying the main model again. Set `FallbackModel` to `"none"` to turn this off.

**Gemini thought signatures:** Gemini 3/4 attach `extra_content.google.thought_signature` to tool calls and reject the next request (400) if it isn't sent back. `Agent/ToolCallExtrasPolicy.cs` hooks into the OpenAI SDK to keep these fields on every tool call.

## Run
1. Get a Gemini API key at https://aistudio.google.com/apikey.
2. Put it in `SimpleAgent/Properties/launchSettings.json` → `"GEMINI_API_KEY": "<your key>"` (in both the `http` and `https` profiles).
   That file is git-ignored. On a fresh clone, copy `launchSettings.example.json` to `launchSettings.json` first.
3. Run the app:
   ```powershell
   dotnet run --project SimpleAgent --launch-profile http
   ```
4. Open http://localhost:5188. Without a key the UI still works and the agent tells you which key to set.

Alternatives to launchSettings: `$env:GEMINI_API_KEY = "..."`, or `dotnet user-secrets set Agent:ApiKey "..." --project SimpleAgent`.

To switch provider, change `"Provider"` in `appsettings.json` to `Sarvam` or `OpenAI` and supply that provider's key.

## Layout
| Path | Purpose |
|---|---|
| `Agent/ChatClientFactory.cs` | Picks the provider and builds the `IChatClient` (endpoint, model, key) |
| `Agent/ChatAgent.cs` | The agent loop: model → tool calls → results → model, with a step cap |
| `Agent/Tools/*` | Provider-neutral `IAgentTool`s: `get_weather`, `get_current_datetime`, `create_booking`, `list_bookings`, `cancel_booking` |
| `Agent/Guardrails/*` | Input checks, output checks and sensitive-data redaction |
| `Agent/ConversationStore.cs` | Short-term memory for each browser (in-process) |
| `Pages/Index.cshtml(.cs)` | Chat UI and handlers |

## Guardrails
1. **Input**: empty or too-long messages, common prompt-injection phrasing, and card, SSN or password text are blocked before reaching the model.
2. **System prompt**: sets the scope (Q&A, weather, bookings), refuses harmful or professional-advice requests, resists persona changes, never invents weather data.
3. **Tools**:
   - Only registered tools can run.
   - Malformed argument JSON is rejected.
   - Every argument is validated on the server (types, lengths, enum, date range, party size).
   - `user_confirmed` is required before a booking is created or cancelled.
   - Tool errors go back to the model as `{"error": ...}`.
4. **Loop limits**: at most 5 model calls per message and 60 messages per conversation.
5. **Provider safety filter**: a `content_filter` finish reason is shown as a polite decline.
6. **Output**: a canary marker detects a leaked system prompt, and card or ID numbers are redacted.
7. **Errors**: each of these produces a friendly message:
   - A bad or restricted key (401 / 403).
   - A rate limit or used-up free quota (429), or Gemini prepaid credit used up (402).
   - An unknown model (404).
   - Server errors and network failures.
8. **Transport**: per-client rate limit (15 per minute), antiforgery tokens, HttpOnly conversation cookie, and the UI renders replies as text (no HTML injection).

## Tests
```powershell
dotnet test SimpleAgent.sln
```
The xUnit project `SimpleAgent.Tests` has 195 tests. They cover the guardrails, the tool argument validation, every tool, the conversation store, the provider factory (Gemini, Sarvam and OpenAI endpoints, models, keys), and the full agent loop. For the loop, the provider's HTTP API is replaced by a fake handler that speaks the OpenAI chat-completions format, so the tests need no key and no network.

## Extending later
- **Another provider** (Azure OpenAI, Gemini, Ollama, back to Claude...): add a case in `ChatClientFactory` that returns that provider's `IChatClient`.
- **Weather**: `WeatherTool` uses Open-Meteo: the geocoding API turns the place name into coordinates, then the forecast API returns current conditions and a 1–7 day forecast. It has a 10 s timeout, and errors come back as tool errors (unknown place, service down). Open-Meteo is free for non-commercial use. For commercial use, get an Open-Meteo plan or swap in another provider inside `WeatherTool`.
- **Database bookings**: replace `BookingStore` with an EF Core repository.
- **Persistent memory**: replace `ConversationStore` with Redis or SQL.
- **New capability**: add a class implementing `IAgentTool` and register it in `Program.cs`.
