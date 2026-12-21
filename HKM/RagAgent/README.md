# RAG Agent – Healthcare Records + Enterprise Archive (.NET 8)

One AI agent that answers plain-English questions over two kinds of documents:

- **HSES (healthcare):** clinical notes, lab reports, medication records, discharge summaries, vitals
- **ESS (enterprise):** project charters, decision logs, change requests, status updates, meeting notes

Built with **.NET 8 + Semantic Kernel + Azure OpenAI**. All data is synthetic.

## The two guardrails

| Guardrail | Where it is enforced |
|---|---|
| Users only see what they are authorized to see | **In C# code**, inside every tool (`UserContext.CanAccess...`). The LLM never sees records it is not allowed to. Every attempt is written to `audit.log`. |
| No made-up answers | System prompt: answer only from tool results, cite every fact, say "not available" when there is nothing. Tools return a fixed `NO_RESULTS` code. |

## The AI delegation loop

```
User question
   │
   ▼
┌──────────────┐  "call search_patient_records(P001, HbA1c)"   ┌──────────────────────┐
│     LLM      │ ─────────────────────────────────────────────▶│  C# tool             │
│ (decides the │                                               │  1. check access     │
│  next step)  │ ◀─────────────────────────────────────────────│  2. retrieve docs    │
└──────────────┘     documents with [SOURCE: DOC-...] tags     └──────────────────────┘
   │   ▲  repeats until the LLM has enough (max 8 steps)
   ▼
Final answer with citations, "not available", or "not authorized"
```

The loop is written by hand in `Agent/DelegationLoopAgent.cs` so you can see every step.
When the app runs, each step is printed in the console (`[step 1] AI delegates -> ...`).

## Project layout

```
RagAgent/
  Program.cs                      console app, user switching, commands, --api / --selftest modes
  SelfTest.cs                     tests the guardrails with no LLM (dotnet run -- --selftest)
  RagAgent.http                   ready-made API requests for the demo
  Api/
    ApiHost.cs                    ASP.NET minimal API (/api/ask, /api/users, ...)
  Agent/
    DelegationLoopAgent.cs        the delegation loop (returns answer + steps)
    AgentFactory.cs               builds one agent per user, with that user's own tools
    SystemPrompt.cs               the guardrail rules for the LLM
  Plugins/
    PatientRecordsPlugin.cs       list_my_patients, search_patient_records, get_patient_documents
    ProjectArchivePlugin.cs       list_my_projects, search_project_archive, get_project_documents
    ToolHelpers.cs                result codes, date/type filters, source formatting
  Services/
    DataStore.cs                  loads the JSON data
    UserContext.cs                current user + access checks
    KeywordSearch.cs              simple TF-IDF retriever (swap for Azure AI Search later)
    AuditLog.cs                   logs every allowed or denied access
  Models/Models.cs
  Data/
    patients.json                 38 documents for 6 patients
    projects.json                 12 documents for 3 projects
    users.json                    6 users with their access rights
```

## Run it

1. Install the .NET 8 SDK.
2. Test the guardrails without Azure:
   ```
   dotnet run -- --selftest
   ```
3. Pick an LLM. Copy `appsettings.example.json` to `appsettings.json` (git-ignored) and fill in the `Llm` section,
   or set the environment variables `LLM_PROVIDER`, `LLM_ENDPOINT`, `LLM_API_KEY`, `LLM_MODEL`.

   | Provider | Cost | Endpoint | Example model |
   |---|---|---|---|
   | groq | Free tier, no card | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
   | gemini | Free tier | `https://generativelanguage.googleapis.com/v1beta/openai/` | current Flash model from AI Studio |
   | ollama | Free, runs locally, no key | `http://localhost:11434/v1` | `qwen3` or `llama3.1` (run `ollama pull qwen3` first) |
   | azure | Paid | your Azure OpenAI URL | your deployment name |

   For another provider, replace the four values with that row of the table.
   The model must support tool calling. Ollama keeps all data on your own machine, which suits healthcare data.
4. Start the agent:
   ```
   dotnet run
   ```

## Run it as a Web API

```
dotnet run -- --api          # listens on http://localhost:5080
```

Open **http://localhost:5080/swagger** in the browser to see and try every endpoint.
On `POST /api/ask`, click **Try it out**, type a user in the **X-User-Id** box (for example `dr.mehta`),
edit the question in the body and click **Execute**.

| Method | URL | What it does |
|---|---|---|
| GET | `/health` | Is the API up? |
| GET | `/api/users` | Demo users and their access |
| POST | `/api/ask` | Ask a question. Header `X-User-Id`, body `{ "question": "...", "sessionId": "optional" }` |
| DELETE | `/api/sessions/{id}` | Clear a conversation |

Example response from `/api/ask`:

```json
{
  "sessionId": "demo1",
  "user": "dr.mehta",
  "answer": "Ramesh Kumar's blood pressure improved from 152/94 to 128/82 ... Sources: DOC-P001-02 ...",
  "steps": [
    { "step": 1, "tool": "list_my_patients", "arguments": "", "resultPreview": "Patients you are authorized to see:" },
    { "step": 2, "tool": "get_patient_documents", "arguments": "patientId=\"P001\", documentType=\"Vitals\"", "resultPreview": "Documents for patient P001 (5 document(s)):" }
  ]
}
```

The `steps` list shows the delegation loop. Ready-made requests are in `RagAgent.http`
(open it in Visual Studio or VS Code and click "Send Request").

> **Demo only:** the user comes from the `X-User-Id` header. In a real system it must come from the
> sign-in token (Entra ID), so a caller cannot pretend to be someone else.

## Demo users

| User | Role | Can see |
|---|---|---|
| dr.mehta | Physician | P001 Ramesh Kumar, P002 Anita Desai, P003 Joseph Mathew |
| dr.rao | Physician | P004 Fatima Shaikh, P005 Vikram Singh, P006 Meera Iyer |
| nurse.kaur | Nurse Practitioner | P001, P004 |
| emp.arjun | Engineer | PRJ-ATLAS, PRJ-NOVA |
| emp.sara | Billing Analyst | PRJ-ORION |
| mgr.priya | Program Manager | all three projects |

Switch user with `/user dr.rao`. Switching clears the conversation so nothing carries over between users.

## Demo script (type `/demo` in the app)

**As dr.mehta**
- *Summarize Ramesh Kumar's blood pressure trend over the last 12 months.* → table of 5 readings, improving, with sources
- *What medications is P003 on, and why was he admitted?* → uses two documents, both cited
- *Show me the discharge summary for P005.* → **not authorized**
- *Has Anita Desai had an MRI?* → **not available**

**As emp.arjun**
- *Why was the Atlas go-live date moved?* → CR-07 audit logging, with sources
- *What clearinghouse vendor did Orion choose?* → **not authorized**
- *Show me Ramesh Kumar's lab results.* → **not authorized** (non-clinical user)

**As mgr.priya**
- *Give me a status summary across all projects.*

## Going further

- Replace `KeywordSearch` with **Azure AI Search** (vector + keyword hybrid). Store `OwnerId` on each
  chunk and add a security filter like `OwnerId eq 'P001'`. The tools and loop stay the same.
- Take the current user from the sign-in token (Entra ID) instead of the `/user` command.
- Add a small web page (React or Blazor) that calls `/api/ask`.
