# 03 – Platform API Contract (v1)

This is the contract between the Angular frontend and the `Agent.API` backend.
All payloads are JSON with **camelCase** property names. All times are ISO‑8601 UTC strings.
Every `/api/**` endpoint (except `/api/auth/dev-token` and the payment webhook) requires
`Authorization: Bearer <jwt>`. Errors use RFC 7807 `ProblemDetails` (`{ title, status, detail, traceId }`).

Base URL (local): `http://localhost:5080`

## 1. Authentication

### POST /api/auth/dev-token  *(Development environment only)*
Request: `{ "userName": "demo.user", "role": "Customer" | "Admin", "tenantId": "demo" }`
Response:
```json
{ "accessToken": "eyJ...", "expiresAt": "2026-12-11T12:00:00Z",
  "user": { "id": "demo.user", "name": "demo.user", "roles": ["Customer"], "tenantId": "demo" } }
```
Production uses an external OAuth 2.0 / OIDC issuer (e.g. Microsoft Entra ID); the token must carry `tenant_id` and `role` claims.

## 2. Customer endpoints

### GET /api/agents
```json
[{ "key": "clinic", "name": "Clinic Appointment Assistant", "description": "...",
   "agentType": "clinic-booking", "isDemo": true, "welcomeMessage": "Hello! ...",
   "supportsVoice": false }]
```

### POST /api/agents/{agentKey}/conversations
Request: `{}` → Response: `{ "conversationId": "guid", "sessionId": "guid", "welcomeMessage": "...", "isDemo": true }`

### POST /api/agents/{agentKey}/conversations/{conversationId}/messages
Request: `{ "message": "I want to book an orthopedic appointment tomorrow" }` → `ChatResponse`

### POST /api/conversations/{conversationId}/confirmations/{confirmationId}
Request: `{ "decision": "confirm" | "reject" }` → `ChatResponse`
The backend validates the confirmation server-side and executes the transaction deterministically.

### GET /api/conversations
`[{ "id", "agentKey", "status", "workflowState", "startedAt", "lastActivityAt", "preview" }]`

### GET /api/conversations/{conversationId}
```json
{ "id": "guid", "agentKey": "clinic", "status": "Active", "workflowState": "AwaitingConfirmation",
  "isDemo": true,
  "messages": [{ "id": "guid", "role": "user" | "assistant", "content": "text",
                 "createdAt": "...", "blocks": [UiBlock] }] }
```

### DELETE /api/conversations/{conversationId}
Permanently deletes one of the caller's own conversations → `204`. Removes messages, workflow state, sessions, confirmations,
tool logs, handovers and feedback. Booking/order records are kept (unlinked). `404` if not the owner, `409` while a booking is
executing/being verified or an order awaits payment. Audited as `conversation.deleted`.

### POST /api/conversations/{conversationId}/feedback
Request: `{ "messageId": "guid|null", "rating": 1 | -1, "comment": "optional" }` → `204`

### ChatResponse
```json
{
  "conversationId": "guid",
  "messageId": "guid",
  "message": "assistant text (markdown-lite: plain text with line breaks)",
  "workflowState": "Initialized | IntentIdentified | IdentityVerified | InformationCollected | AvailabilityValidated | AwaitingConfirmation | TransactionExecuting | TransactionCompleted | Failed | Cancelled | Expired | RequiresClarification | PendingPayment | RequiresHumanIntervention | TransactionStatusUnknown",
  "blocks": [UiBlock],
  "isDemo": true,
  "handover": false,
  "usage": { "promptTokens": 0, "completionTokens": 0 }
}
```

### UiBlock
`{ "type": string, "title": string | null, "data": object }`

| type | data |
|---|---|
| `clinics` | `{ items: [{ id, name, address }] }` |
| `providers` | `{ items: [{ id, name, specialty, clinicName }] }` |
| `slots` | `{ items: [{ slotId, providerId, providerName, clinicName, start, end, appointmentType }] }` |
| `appointment` | `{ appointmentId, status, providerName, clinicName, start, appointmentType, reason }` |
| `products` | `{ items: [{ productId, variantId, name, description, price, currency, inStock, imageUrl }] }` |
| `cart` | `{ cartId, currency, items: [{ variantId, name, quantity, unitPrice, lineTotal }], subtotal, discount, tax, deliveryFee, total }` |
| `confirmation` | `{ confirmationId, kind: "appointment"\|"reschedule"\|"cancellation"\|"order"\|"order-cancellation", summary, details: { [label]: value }, expiresAt }` |
| `transaction` | `{ reference, kind, status, isDemo, details: { [label]: value } }` |
| `payment` | `{ paymentUrl, amount, currency, expiresAt, isDemo }` |
| `handover` | `{ handoverId, status, message }` |
| `emergency` | `{ message, phone }` |

**UI conventions**
* `slots` / `products` items are clickable; clicking sends a normal chat message, e.g.
  `"I'd like the 11:30 slot with Dr. X (slot id slot-123)"` or `"Please add <name> (variant <variantId>) to my cart"`.
* `confirmation` renders a summary card with **Confirm** and **Cancel** buttons that call the confirmations endpoint.
* When `isDemo` is true, the UI must show a visible "DEMO – no real booking/order" badge on transaction cards and in the header.

## 3. Real-time (SignalR)

Hub: `/hubs/chat` (JWT passed as `?access_token=` query parameter).

Client → server: `SendMessage(agentKey: string, conversationId: string, message: string)` returns `ChatResponse`.

Server → caller events:
* `status` → `{ conversationId, text }` (e.g. "Checking availability…")
* `delta` → `{ conversationId, text }` (incremental assistant text)
* `completed` → `ChatResponse`
* `error` → `{ conversationId, message }`

The REST message endpoint is the fallback when SignalR is unavailable.

## 4. Admin endpoints (role `Admin`)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/dashboard` | `{ conversations, activeConversations, transactions, completedTransactions, failedTransactions, pendingHandovers, totalTokens, estimatedCost, byAgent: [{ agentKey, conversations, transactions, tokens, cost }] }` |
| GET | `/api/admin/agents` | `AgentConfig[]` |
| GET | `/api/admin/agents/{key}` | `AgentConfig` |
| PUT | `/api/admin/agents/{key}` | body `AgentConfigUpdate` (AgentConfig minus key/version/updatedAt, plus `version` for optimistic concurrency) → `AgentConfig` |
| GET | `/api/admin/agents/{key}/prompts` | `[{ id, version, content, isActive, notes, createdAt, createdBy }]` |
| POST | `/api/admin/agents/{key}/prompts` | `{ content, notes, activate }` → prompt |
| POST | `/api/admin/agents/{key}/prompts/{id}/activate` | → prompt |
| GET | `/api/admin/agents/{key}/tools` | `[{ name, description, risk, enabled, requiresIdentity, requiresConfirmation, allowedRoles: string[] }]` |
| PUT | `/api/admin/agents/{key}/tools/{toolName}` | `{ enabled, allowedRoles }` → tool |
| GET | `/api/admin/conversations?agentKey=&status=&page=1&pageSize=20` | `{ items: [{ id, agentKey, userId, status, workflowState, messageCount, startedAt, lastActivityAt }], total }` |
| GET | `/api/admin/conversations/{id}` | conversation detail + `toolExecutions: [{ toolName, status, durationMs, createdAt, error }]` |
| DELETE | `/api/admin/conversations/{id}` | same rules as the customer delete, any conversation in the tenant → `{ conversationId, messages, toolLogs, confirmations, handovers, feedback, transactionsKept }` |
| GET | `/api/admin/transactions?status=` | `[{ id, reference, agentKey, kind, status, isDemo, amount, currency, createdAt, conversationId }]` |
| GET | `/api/admin/handovers?status=` | `[{ id, conversationId, agentKey, reason, status, priority, createdAt, assignedTo, resolutionNotes }]` |
| POST | `/api/admin/handovers/{id}/assign` | `{}` → handover (assigned to caller) |
| POST | `/api/admin/handovers/{id}/resolve` | `{ notes, returnToAgent }` → handover |
| GET | `/api/admin/usage?days=30` | `[{ date, agentKey, requests, promptTokens, completionTokens, estimatedCost }]` |
| GET | `/api/admin/audit-logs?page=1&pageSize=50` | `{ items: [{ id, action, entityType, entityId, userId, createdAt, details }], total }` |
| GET | `/api/admin/integrations` | `[{ agentKey, name, mode: "Mock"\|"Live", baseUrl, healthy }]` |
| GET | `/api/admin/llm-providers` | `[{ name, model, baseUrl, configured }]` |
| GET | `/api/admin/knowledge?agentKey=` | `[{ id, agentKey, title, fileName, version, status, chunkCount, createdAt }]` |
| POST | `/api/admin/knowledge` | multipart form: `file`, `agentKey`, `title` → document |
| POST | `/api/admin/knowledge/{id}/reindex` | → document |
| DELETE | `/api/admin/knowledge/{id}` | `204` |

### AgentConfig
```json
{ "key": "clinic", "name": "...", "description": "...", "agentType": "clinic-booking",
  "enabled": true, "llmProvider": "Gemini", "model": "gemini-3.5-flash", "temperature": 0.2,
  "maxIterations": 6, "maxTokensPerTurn": 40000, "sessionTimeoutMinutes": 30,
  "supportedLanguages": ["en"], "businessHours": "Mon-Fri 08:00-18:00",
  "allowTextConfirmation": true, "escalationKeywords": ["human", "agent"],
  "welcomeMessage": "...", "knowledgeEnabled": true, "requiredFields": ["patient", "provider", "slot", "reason"],
  "version": 3, "updatedAt": "..." }
```
