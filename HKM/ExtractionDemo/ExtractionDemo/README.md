# Speech/Text → Typed, Validated, Traceable JSON
Microsoft Agent Framework + **Ollama or Claude** + ASP.NET Core + Swagger

## Flow (AI delegation loop)
```
Audio --Whisper--> Transcript
                       │
        ┌──────── Orchestrator (C#, deterministic) ─────────┐
        │  Extractor agent (LLM)    ─▶ Validator            │
        │        ▲                     (trace + playbook)   │
        │        └── feedback ◀────────┤ errors             │
        │                              ▼ passed             │
        │                  Reviewer agent (LLM)             │
        │        ┌── feedback ◀────────┤ issues             │
        │        ▼                     ▼ approved           │
        │      retry               ACCEPTED (200)           │
        │  max attempts / same errors twice ─▶ ESCALATED (422)
        └───────────────────────────────────────────────────┘
```

## Setup
Pick a provider in `appsettings.json` with `LLM_PROVIDER`: `ollama` (default) or `claude`.

### Ollama (free / local, no key in code)
1. Install Ollama and sign in once: `ollama signin` (this adds your PC under Settings > Keys on ollama.com)
2. Pick a model:
   - Cloud model (runs on Ollama's servers, no GPU needed): e.g. `gpt-oss:120b-cloud`. See https://ollama.com/search?c=cloud
   - Local model (runs on your PC): default is `qwen3.5:4b`. The app sends a 16K context window
     (`OLLAMA_CONTEXT_LENGTH` in appsettings.json) so the prompt is not cut off.
3. Test it: `ollama run qwen3.5:4b "hello"`
```json
{ "LLM_PROVIDER": "ollama", "OLLAMA_MODEL": "qwen3.5:4b", "OLLAMA_REVIEWER_MODEL": "" }
```

### Claude API (paid, from platform.claude.com)
```json
{ "LLM_PROVIDER": "claude", "ANTHROPIC_API_KEY": "sk-ant-...", "CLAUDE_MODEL": "claude-sonnet-5-5" }
```

### Audio (optional)
Neither provider does speech-to-text here, so audio uses Azure OpenAI Whisper:
`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_WHISPER_DEPLOYMENT`.

## Run
```powershell
Remove-Item -Recurse -Force bin, obj -ErrorAction SilentlyContinue
dotnet restore
dotnet run
```
Open **http://localhost:5080/swagger**

## Swagger endpoints
| Endpoint | Use |
|---|---|
| `POST /api/extract/clinical` | `{ "text": "...", "referenceDate": "2026-12-14" }` — empty text = built-in sample |
| `POST /api/extract/quote` | same, for freight quote emails |
| `POST /api/extract/clinical/audio` | upload .wav/.mp3/.m4a (needs Whisper settings) |
| `POST /api/extract/quote/audio` | same, for voice messages |
| `GET /api/samples/{clinical\|quote}` | sample text to copy and edit |
| `GET /api/playbook` | current rules and instructions |
| `PUT /api/playbook/{mode}/rules` | replace rules (saved to playbook.json) |
| `POST /api/playbook/reload` | reload after editing playbook.json by hand |

Response: **200** accepted, **422** escalated to human. Both include `data`, `fields`
(status + span per field), `warnings`, `errors`, `history`. A copy is saved in `output/`.

## How typed JSON works
`ExtractionService.RunJsonAsync<T>` builds a JSON schema from the C# class, puts it in the prompt,
and parses the model's reply into the class. If the reply does not parse, the loop treats it as
malformed and retries (fail closed). The Validator then checks the content.

## Rules implemented
| Rule | Where |
|---|---|
| Schema first (the contract) | `Models.cs` → `ClinicalNote`, `QuoteRequest` |
| Malformed output → reject | `RunJsonAsync` + `DelegationLoop` |
| 3 states: extracted / inferred / missing | `Traced.Status`, checked in `Validator.CheckField` |
| Missing = null, never guessed | missing + value → rejected |
| Source span (start, end, text) | Model returns exact quote → `Validator.FindSpan` computes positions. Quote not in transcript → rejected (hallucination) |
| Business rules | **`playbook.json`**, evaluated by `RuleEngine` in `Playbook.cs` |

## Playbook rule types
| type | params |
|---|---|
| `required` | – |
| `mustBeExtracted` | – (inferred not allowed) |
| `range` | `min`, `max` |
| `regex` | `pattern` |
| `allowed` | `values` |
| `date` | `notPast`, `maxDaysAhead` |
| `greaterThan` | `otherField` |
| `minItems` | `min` |

Every rule can have `severity` (`reject` default, or `warn`) and `message`. `[*]` matches list items.

## If a package API name differs
Packages use floating versions. If something doesn't resolve, pin versions in the .csproj.
- Claude C# SDK: https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/csharp
- Agent Framework + Anthropic: https://learn.microsoft.com/agent-framework/agents/providers/anthropic
