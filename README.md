# C-CDA Assistant: an agentic chatbot for a patient's C-CDA

*Day1 · AI Training*

Upload a patient's C-CDA (the XML clinical summary that EHRs exchange), then ask questions about
it in a chat: "what medications is she on?", "any allergies?", "what needs attention?". The chat
remembers the conversation, so follow-ups like "since when?" work.

## Is this agentic AI?

**Yes.** It's a small agent, not a plain chatbot, and the difference is in who decides what to read:

| | Plain chatbot | This project |
|---|---|---|
| How the C-CDA reaches the model | The whole document is pasted into the prompt | The document is **not** in the prompt |
| Who decides what to read | Nobody: the model sees everything at once | **The model**: for each question it picks which tools to call and in what order |
| Steps per question | One request, one answer | A loop: call a tool → read the result → call another or answer |

The agent has four tools over the uploaded document:

| Tool | What it does |
|---|---|
| `get_patient_demographics` | Name, date of birth, sex, language, address, and who wrote the document |
| `list_sections` | What the document contains (medications, allergies, problems, results…) |
| `get_section` | Reads one section: its narrative and its codes (RxNorm, SNOMED CT, LOINC…) |
| `search_record` | Finds a word anywhere in the document, with the section it's in |

For "What does she need attention for?" the model typically calls `list_sections`, then
`get_section` on problems, medications, allergies and results, and answers once it has read
enough. Each answer in the chat shows the lookups the agent chose ("Looked up 4 things in the C-CDA").

```
question ─► model ─► wants a tool? ── yes ─► run tool on the C-CDA ─► result back to model ─┐
               ▲                                                                            │
               └────────────────────────────────────────────────────────────────────────────┘
                          no ─► answer (with the section each fact came from)
```

## SDKs used (all free and open source)

| SDK | Role |
|---|---|
| [Microsoft.Extensions.AI](https://www.nuget.org/packages/Microsoft.Extensions.AI) | One `IChatClient` interface for every model, plus the tool-calling loop (`UseFunctionInvocation`) |
| [Google.GenAI](https://www.nuget.org/packages/Google.GenAI) (official Google SDK) | Talks to Gemini. Google's free tier covers this project |
| [OllamaSharp](https://www.nuget.org/packages/OllamaSharp) | Talks to a local [Ollama](https://ollama.com) model: free, and the document never leaves your PC |
| [Anthropic](https://www.nuget.org/packages/Anthropic) (official C# SDK) | Talks to Claude. The SDK is free; Claude API calls are paid per use |

Switching model is a config change (`AI:Provider`: `Gemini`, `Ollama` or `Claude`). The agent,
tools and loop stay the same.

## Run it

Needs the [.NET 8 SDK](https://dotnet.microsoft.com/download).

### Option A: Gemini (free tier). This is the default.

1. Create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Save it in .NET user secrets. They're stored in your Windows profile, outside this repository:
   ```
   dotnet user-secrets set "AI:Gemini:ApiKey" "your-key" --project src/CcdaChatbot
   ```
   Never put the key in `appsettings.json` or commit it.
3. Start the app and open http://localhost:5203:
   ```
   dotnet run --project src/CcdaChatbot
   ```

The model is `gemini-3.5-flash-lite`; change it in `AI:Gemini:Model`. If Google answers that a
model is "no longer available to new users", set the model its message names. **On the free tier Google may
use what you send to improve its products, and people may read it**, so use only the synthetic
files in `samples/`.

### Option B: Ollama (free, runs on your PC)

1. Install Ollama from [ollama.com](https://ollama.com).
2. Download a model that can use tools:
   ```
   ollama pull llama3.2:3b
   ```
3. Set `"Provider": "Ollama"` in [`appsettings.json`](src/CcdaChatbot/appsettings.json), then start the app:
   ```
   dotnet run --project src/CcdaChatbot
   ```
4. Open http://localhost:5203 and upload a file from [`samples/`](samples).

`llama3.2:3b` (about 2 GB) is the default because it runs on an ordinary laptop CPU. Any Ollama
model that supports tool calling works: on a machine with a GPU or plenty of free RAM, try
`llama3.1` (8B) for better answers. Set it in `AI:Ollama:Model` in
[`appsettings.json`](src/CcdaChatbot/appsettings.json), along with `ContextLength` (how much text
the model can hold; Ollama's own default is too small for this agent) and `TimeoutMinutes`.
Small local models sometimes skip a lookup or misread a question, so expect weaker answers than
Claude gives.

### Option C: Claude

1. Sign in once: `ant auth login` (a browser sign-in to a Claude Console account; no key to copy).
   Or set an API key from console.anthropic.com instead:
   ```
   setx ANTHROPIC_API_KEY "your-key"
   ```
   Or keep it in user secrets: `dotnet user-secrets set "AI:Claude:ApiKey" "your-key" --project src/CcdaChatbot`.
   Never put a key in `appsettings.json` or commit one.
2. Pick Claude, either by setting `"Provider": "Claude"` in `appsettings.json` or for one run:
   ```
   $env:AI__Provider = "Claude"; dotnet run --project src/CcdaChatbot
   ```

The app uses `claude-opus-5-5` (change it in `AI:Claude:Model`) and asks the API to retry on its
default fallback model if a safety check declines a question.

## Test files

[`samples/`](samples) holds two **synthetic** C-CDAs from the ONC certification test data
(Katherine Jones and Thomas Manfred). They are not real people.

## Privacy

A C-CDA is protected health information.

- Upload only test documents unless your AI provider is covered for health data (a BAA). The
  Gemini free tier is not: Google may use and review what you send. With Ollama, nothing leaves
  your computer.
- The app keeps each upload in memory only, never on disk, and drops it after an hour without use.
  Restarting the app clears everything.
- This repository is shared: **never commit a real patient's C-CDA**.

## Project layout

```
src/CcdaChatbot/
  Ccda/CcdaParser.cs          C-CDA XML → patient + sections (narrative tables become readable lines)
  Agent/CcdaTools.cs          the four tools the model can call
  Agent/CcdaAgent.cs          system prompt, conversation memory, one question at a time per chat
  Agent/ChatClientFactory.cs  picks Ollama or Claude and adds the tool-calling loop
  Program.cs                  web API: upload, ask, end chat
  wwwroot/                    the chat page (plain HTML/CSS/JS)
tests/CcdaChatbot.Tests/      parser, tools, agent loop, and wire tests for both providers
samples/                      synthetic test C-CDAs
```

## Tests

```
dotnet test
```

The tests need neither Ollama nor an API key. The agent tests script the model's replies, and the
wire tests run the real Anthropic and OllamaSharp clients against a local stand-in server to check
what is sent (model, tools, fallback setting, tool results).
