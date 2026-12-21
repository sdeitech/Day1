# Agentic Forecast (HSS + ESS)

Two projects:

- **AgenticForecast.Api**: .NET 8 Web API with the agent delegation loop (port 5080)
- **AgenticForecast.Web**: Blazor Web App front end (Interactive Server, port 5090)

## Quick start

```bash
# terminal 1: API
cd src/AgenticForecast.Api
dotnet user-secrets set "LLM:ApiKey" "<your Groq key>"   # or keep it in appsettings.Development.json
dotnet run

# terminal 2: front end
cd src/AgenticForecast.Web
dotnet run
```

Open http://localhost:5090. In Visual Studio: right-click the solution > Configure Startup Projects > Multiple startup projects > start both.

## Front end (Blazor)

| Page | What it shows |
|---|---|
| Overview | Tonight's flag count, watch list, missing-data patients, tomorrow's flower forecast, model vs baseline at a glance |
| Ask the agents | Type a goal (or pick an example). The answer and a **live trace** of every orchestrator turn, delegation and tool call stream in as they happen. Click a step to see its detail. Stop button cancels the run. |
| HSS patient risk | Date picker; flagged patients with probability, change from their own 7-day normal, and reason; watch list; patients with no usable data. Patient trend tab with 14-day SpO2 / systolic / heart rate charts and the training limits drawn in. Model tab with both confusion matrices, recall/precision/accuracy, and feature weights. |
| ESS flower demand | Date picker and "promotion tomorrow" switch; forecast card per flower; sales history chart with stockout days shaded; per-flower MAE/WAPE table with a better / not better verdict. |
| Data quality | Every gap in both files with counts and handling, plus device replacements. |

Built with Bootstrap 5 and Bootstrap Icons from CDN and a small built-in SVG chart, so there are no NuGet packages to restore. The front end calls the API from the server, so the API needs no CORS. Change `Api:BaseUrl` in `src/AgenticForecast.Web/appsettings.json` if the API runs elsewhere.

---

# API

A .NET 8 Web API where an **orchestrator agent delegates work to specialist agents in a loop**, using Groq (`openai/gpt-oss-120b`) as the LLM. It covers the two use cases in *"Trends and prediction: HSS and ESS use cases explained"*:

- **HSS**: each evening, flag patients who may cross a risk threshold tomorrow, for clinician review.
- **ESS**: each evening, forecast tomorrow's units for each flower, for ordering.

## How the delegation loop works

```
POST /api/agent/run  { "goal": "..." }
        |
        v
  Orchestrator (LLM)  -- plans, has ONE tool: delegate_task(agent, task)
        |   ^
        |   |  result text
        v   |
  Specialist agent (LLM + its own tools, its own loop)
        |
        v
  Deterministic C# tools (cleaning, features, models, metrics)
```

1. The orchestrator reads the goal and calls `delegate_task` with one focused task.
2. The chosen specialist runs its own think -> call tool -> observe loop and returns a written result.
3. The orchestrator reads it and decides: delegate again, correct course, or answer.
4. Before any final HSS patient list or ESS order advice, it sends the draft to `review_agent`.
5. The loop stops when it answers, or hits `OrchestratorMaxIterations` / `MaxDelegations` (then it is forced to answer with what it has).

The LLM never computes numbers. Every number comes from plain C# code, so results are repeatable and checkable. The response includes a full `trace` of every turn, delegation and tool call.

| Agent | Tools | Job |
|---|---|---|
| `data_quality_agent` | `hss_data_quality_report`, `ess_data_quality_report` | Finds and counts data gaps |
| `hss_risk_agent` | `hss_patient_features`, `hss_evaluate_models`, `hss_flag_patients` | Patient trends, baseline vs logistic regression, tonight's review list |
| `ess_forecast_agent` | `ess_flower_features`, `ess_evaluate_models`, `ess_forecast_tomorrow` | Flower features, baseline vs linear regression, tomorrow's forecast |
| `review_agent` | none | Checks drafts against the document's safety and method rules |

## Run it

Needs the .NET 8 SDK.

```bash
cd src/AgenticForecast.Api
dotnet user-secrets set "LLM:ApiKey" "<your Groq key>"   # or keep it in appsettings.Development.json
dotnet run
```

Open http://localhost:5080/swagger, or use `AgenticForecast.Api.http` in Visual Studio / VS Code.

The API key is read from (first match wins): environment variable `LLM__ApiKey`, user-secrets, `appsettings.Development.json`, `appsettings.json`. `appsettings.Development.json` is git-ignored.

To switch provider, change `LLM:Endpoint` and `LLM:Model` to any OpenAI-compatible service.

## Endpoints

| Method | Path | LLM? | Purpose |
|---|---|---|---|
| POST | `/api/agent/run` | yes | Run the delegation loop on a goal |
| POST | `/api/agent/run/stream` | yes | Same, streamed as NDJSON: one `step` line per trace step, then `result` or `error` |
| GET | `/api/agent/agents` | no | List agents and tools |
| GET | `/api/hss/quality` | no | HSS data gaps |
| GET | `/api/hss/patients` | no | Patient ids |
| GET | `/api/hss/evaluate` | no | HSS baseline vs model on the time split |
| GET | `/api/hss/flags?date=2026-11-19` | no | Patients to review tomorrow |
| GET | `/api/hss/patients/{id}/features?date=` | no | One patient's trend |
| GET | `/api/ess/quality` | no | ESS data gaps |
| GET | `/api/ess/flowers` | no | Flower names |
| GET | `/api/ess/flowers/{flower}/history?to=&days=90` | no | Daily sales for charts |
| GET | `/api/ess/evaluate?flower=` | no | ESS baseline vs model (MAE, WAPE) |
| GET | `/api/ess/forecast?date=2026-11-29` | no | Tomorrow's units per flower |
| GET | `/api/ess/flowers/{flower}/features?date=` | no | Features for one flower/day |

The direct endpoints run the same tools the agents use, so you can test without a key.

Example request:

```json
POST /api/agent/run
{ "goal": "It's the evening of 2026-11-19. Which patients should a clinician review first tomorrow, and how far can we trust the model?" }
```

Example response (shape):

```json
{
  "answer": "...",
  "orchestratorIterations": 4,
  "delegations": 3,
  "hitLimit": false,
  "elapsedMs": 9120,
  "promptTokens": 18400,
  "completionTokens": 2100,
  "trace": [
    { "sequence": 1, "agent": "orchestrator", "depth": 0, "kind": "goal", "summary": "Received goal" },
    { "sequence": 3, "agent": "orchestrator", "depth": 0, "kind": "delegation", "summary": "-> hss_risk_agent" },
    { "sequence": 5, "agent": "hss_risk_agent", "depth": 1, "kind": "tool_call", "summary": "hss_flag_patients({\"date\":\"2026-11-19\"})" }
  ]
}
```

## Method rules built in (from the document)

- **Time split, never shuffled.** HSS: train to 30 Oct 2026, test from 31 Oct. ESS: train to 31 Aug 2026, test 1 Sep to 30 Nov 2026.
- **No leakage.** 7-day averages exclude the predicted day; scaling uses training rows only; ESS uses yesterday's stockout, never the target day's; tonight's flags/forecast train only on outcomes known by that evening.
- **Baselines first.** HSS: same status as today. ESS: same day last week.
- **Right metrics.** HSS: TP/FP/FN/TN, recall, precision, accuracy (with the "always no risk" accuracy to show why accuracy misleads). ESS: MAE and WAPE.
- **Gaps handled safely.** Duplicates removed; impossible values set to missing; missed readings and missing dates counted, never filled with "normal" or zero; device changes and stockouts flagged; flower spellings standardised.
- **Safety.** HSS flags are requests for clinician review, never a diagnosis. The SpO2 < 92 / systolic >= 160 limits are a training rule only and are configurable.

## Results on the bundled synthetic data

From the direct endpoints (your numbers will shift if you change cleaning or features):

| | Baseline | Model |
|---|---|---|
| HSS recall / precision | 68% / 65% | 92% / 55% |
| ESS Marigold WAPE | 34.3% | 16.2% |
| ESS Rose WAPE | 12.6% | 13.3% (model not better yet) |

The HSS model misses far fewer risk days but raises more false alarms; clinicians should choose the balance. For roses the simple model does not beat the baseline yet, which is a good next step (e.g. gradient boosting, better event features).

## Project layout

```
src/AgenticForecast.Web/
  Program.cs                      Blazor + typed HttpClient for the API
  Services/ForecastApiClient.cs   Calls every API endpoint, reads the NDJSON stream
  Services/Markdown.cs            Safe markdown -> HTML for agent answers
  Models/ApiModels.cs             DTOs matching the API's JSON
  Components/Pages/               Home, Agent, Hss, Ess, Quality
  Components/Shared/              LineChart (SVG), CompareBar, ConfusionMatrix, StatCard, GapTable
  wwwroot/app.css                 Styles
src/AgenticForecast.Api/
  Program.cs                      DI + endpoints
  Configuration/Options.cs        LLM, Agent limits, Data paths/split
  Llm/                            OpenAI-compatible client (Groq), chat models
  Agents/Core/                    AgentTool, AgentLoop (tool loop), AgentTrace
  Agents/OrchestratorAgent.cs     Delegation loop
  Agents/Specialists/             Four specialist agents
  Domain/Common/                  CSV reader, logistic + ridge regression, metrics
  Domain/Hss/HssService.cs        HSS cleaning, features, evaluation, flags
  Domain/Ess/EssService.cs        ESS cleaning, features, evaluation, forecast
  Data/                           Synthetic CSVs (no real patients or sales)
```

## Adding an agent

Implement `ISpecialistAgent` (name, description, system prompt, tools) and register it in `Program.cs`:

```csharp
builder.Services.AddSingleton<ISpecialistAgent, MyNewAgent>();
```

The orchestrator picks it up automatically: its name is added to the `delegate_task` enum and its description to the orchestrator's roster.
