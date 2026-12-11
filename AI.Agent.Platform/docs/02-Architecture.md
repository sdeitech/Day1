# 02 – Architecture

## Layers and dependencies
```
Agent.API ──► Agent.Application ──► Agent.Domain
   │  │            ▲      ▲           ▲
   │  └► Agent.Infrastructure ────────┘
   ├► Agent.Clinic   ─► Agent.Application
   └► Agent.Flourish ─► Agent.Application
Agent.Shared ◄── referenced by Application (and transitively everything); depends on nothing.
```
No circular references. Agent modules never reference each other or Infrastructure.

| Project | Responsibility |
|---|---|
| `Agent.Domain` | Entities (18 tables), enums, `WorkflowStateMachine` (transition rules), domain exceptions. No dependencies. |
| `Agent.Shared` | Constants, roles, `UiBlock`, JSON defaults, hashing/HMAC, `SensitiveDataMasker`. |
| `Agent.Application` | Contracts (`IAgent`, `IAgentRegistry`, `IAgentOrchestrator`, `IAgentTool`, `IToolRegistry`, `IToolExecutor`, `ILLMProvider(Factory)`, `IConversationService`, `ISessionStateService`, `IWorkflowEngine`, `IConfirmationService`, `ITransactionService`, `IKnowledgeService`, `INotificationService`, `IHumanHandoverService`, `IAuditService`, `IConversationGuard`, `ITransactionReconciler`), the orchestrator, tool executor, services, guardrails, core prompt, DTOs. |
| `Agent.Infrastructure` | EF Core/PostgreSQL (`AgentDbContext`, migrations, seeding), Redis session state, OpenAI-compatible LLM provider + factory with resilience, document text extraction (txt/md/pdf), mock notifications, background maintenance (expiry, reconciliation, retention). |
| `Agent.Clinic` | Clinic agent definition, prompt, 15 tools, emergency guard, reconciler, `IClinicApiClient` (= `IPatientService` + `IProviderService` + `IAppointmentService`) and the mock clinic system. |
| `Agent.Flourish` | Flourish agent definition, prompt, 17 tools, reconciler, payment-webhook handler, `IFlourishApiClient` (= product/inventory/customer/cart/pricing/delivery/order/payment services) and the mock commerce system. |
| `Agent.API` | Composition root, JWT/OIDC auth, RBAC policies, tenant resolution, rate limiting, CORS, security headers, correlation ids, ProblemDetails, OpenAPI, health checks, Serilog + OpenTelemetry, Key Vault, REST endpoints, SignalR hub, webhook + mock payment page. |

## Turn pipeline (`AgentOrchestrator`)
```
JWT validated → tenant bound (fail-closed) → agent config (enabled, cached) → conversation (owner, not expired)
→ distributed turn lock (Redis) → daily usage limit → workflow loaded → user message persisted
→ handed-over? (AI silent) → reconcile unknown transaction → guardrails (emergency, escalation, injection)
→ pending confirmation + explicit "yes"/"no"? → platform executes/rejects deterministically
→ system prompt = core rules + active prompt version + server-side workflow facts
→ LLM loop (≤ MaxIterations, ≤ MaxTokensPerTurn, ≤ 5 tool calls/iteration, provider fallback on 429/5xx)
     → ToolExecutor: registered? enabled? role allowed? identity verified? commit needs accepted confirmation?
       workflow state allowed? args ≤ 8 KB & schema-valid? timeout → execute → masked log
     → data change while confirmation pending ⇒ confirmation superseded
→ response guard (unverified references removed) → persist message, workflow, usage/cost metric
```

## Adding a new agent (no engine changes)
1. Create `Agent.<Name>` referencing `Agent.Application`.
2. Implement `IAgent` (type, defaults, prompt) and tools (`AgentToolBase<TArgs>`; schema is generated from the args class).
3. Optional: `IConversationGuard`s, `ITransactionReconciler`, integration client + mock.
4. Add `services.Add<Name>Agent(configuration)` in `Program.cs`. The seeder creates its configuration, prompt v1 and tool permissions; admins manage it in the portal.

## Transaction safety
- Commit tools are **never** executable by the LLM: they require a `ConfirmationRecord` the *user* accepted (UI button or an explicit short "yes"), and they read the server-built payload from that record, not LLM arguments.
- Confirmation payload is hashed; any data change supersedes it; confirmations expire (10 min).
- `ITransactionService`: idempotency key = hash(tenant, confirmation) with a **unique index**; duplicates return the stored outcome; timeouts → `TransactionStatusUnknown` → reconcile by idempotency key (never blind retry); background reconciliation every 5 min.
- Business systems remain authoritative: the mock clinic locks slots atomically (concurrency test: 10 parallel bookings → 1 success); the mock store re-validates cart version, stock and total at order creation.
- Payments: hosted page + HMAC-signed webhook with replay protection; the order is complete only after a verified webhook.

## Real-time
SignalR hub `/hubs/chat` streams `status` and `delta` events and returns the final `ChatResponse`. Scale-out requires a Redis backplane (`Microsoft.AspNetCore.SignalR.StackExchangeRedis`) or Azure SignalR Service – not yet added.

## LLM providers ("free keys first")
A single `OpenAiCompatibleProvider` speaks the Chat Completions protocol (tools, SSE streaming, usage, embeddings) and is configured per provider name: **Gemini** (default, free tier), **Groq** (free tier), **OpenRouter** (`:free` models), **Ollama** (local, no key), **OpenAI**, **Azure OpenAI** (v1 endpoint, `api-key` header). Fallback order and per-agent provider/model are configurable. Cost per 1M tokens is configurable for analytics.

## Knowledge base
Upload (txt/md/pdf, ≤10 MB) → text extraction → chunking (900 chars / 150 overlap) → optional embeddings → hybrid search (cosine + keyword) scoped by tenant and agent, exposed to agents only as the read-only `search_knowledge_base` tool. Versioning: re-uploading a title creates a new version and retires the old one. Migration path: move `Embedding` to a `vector` column with pgvector and an HNSW index when the corpus grows (> ~5k chunks).
