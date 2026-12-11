# 05 – Security and Compliance

## Controls implemented
| Control | Implementation |
|---|---|
| Authentication | JWT bearer. `Development` mode: self-issued tokens from `/api/auth/dev-token` (Development environment only; the app refuses to start otherwise). `Oidc` mode: external OAuth 2.0/OIDC authority (e.g. Entra ID). |
| Authorization | Policies `customer` (Customer/Staff/Admin) and `admin` (Admin). Per-tool role permissions stored in `agent_tool_permissions`, enforced by `ToolExecutor`. |
| Tenant isolation | `tenant_id` claim required; scoped `TenantContext` (fail-closed); EF global query filters on all 17 tenant-scoped tables; cross-tenant writes throw. Tested. |
| Ownership | Conversations are visible only to their owner (staff/admin within tenant); appointments/orders are checked against the *verified* subject id (prevents IDOR). |
| Identity verification | Clinic: last name + DOB + phone last 4 (3 attempts, then lockout + handover). Flourish: email + phone last 4. Verified subject id stored server-side; tools never trust LLM-supplied patient/customer ids. |
| Transaction safety | Server-side confirmation records (hash, expiry, supersession), commit tools blocked for the LLM, idempotency keys with unique index, reconciliation instead of blind retry. A typed "yes" executes only when it is the immediate reply to the summary; after any other message the user must confirm explicitly again (the Confirm button on the specific card stays valid). |
| Prompt injection | System prompts are not relied on: permissions, state machine and confirmation are enforced in code. Guard flags injection patterns; tool results/documents are labelled untrusted; response guard strips unissued references. |
| Input validation | Message ≤ 4000 chars, tool args ≤ 8 KB and DataAnnotations-validated, upload ≤ 10 MB with type allow-list, admin config validation ranges. |
| Rate limiting | Per user: chat 60/min, admin 300/min; per IP: dev-token 20/min, webhook 120/min; per-agent daily message limit (Redis counter). |
| Transport & headers | HTTPS redirection + HSTS outside Development; `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, CSP `default-src 'none'` on API responses; CORS allow-list from config. |
| Secrets | No keys in source. Local: `dotnet user-secrets`; deployed: Azure Key Vault (`KeyVault:Uri`, managed identity via `DefaultAzureCredential`). Dev JWT key and webhook secret are generated per run if absent. |
| Logging | Serilog structured logs with correlation id; message contents are not logged; tool arguments/results are masked (`SensitiveDataMasker`) before storage; audit log for config/prompt/tool changes, handovers, transactions, knowledge changes, notifications, payments. |
| Data minimisation & retention | Only ids and minimal fields stored in workflow state; no medical records or card data; messages/tool logs deleted after `Maintenance:RetentionDays` (90); sessions and confirmations expire automatically. |
| Payments | Hosted payment page only, HMAC-SHA256 webhook verification (constant-time compare) with event replay protection. The agent prompt forbids collecting card data. |
| Dependency scanning | NuGet audit enabled for all projects (`NuGetAuditMode=all`, moderate+). Vulnerable transitive packages (OpenTelemetry < 1.20, System.Text.Json 10.0.3, Microsoft.Bcl.Cryptography 10.0.2) were upgraded. Run `npm audit` for the frontend. |
| Production guard | Startup fails in `Production` when any mock integration is active or Development auth is configured. |

## Known gaps / to do before production
- Data encryption at rest relies on the platform (Azure Database for PostgreSQL encryption, Redis TLS). Column-level encryption for verified identifiers is not implemented.
- SignalR access token travels in the query string (standard for WebSockets) – ensure reverse proxies don't log query strings.
- The mock payment page has no anti-forgery token (dev-only, disabled in Production).
- Penetration test, threat model review and DAST have not been performed.
- Frontend stores the JWT in `sessionStorage`; production should use the OIDC authorization-code + PKCE flow with short-lived tokens.

## Healthcare (HIPAA) considerations
**This implementation does not make any deployment HIPAA compliant.** Compliance depends on contracts, processes and configuration:
- A **Business Associate Agreement (BAA)** is required with every vendor that processes PHI: cloud (Azure), the LLM provider, telephony/voice, email/SMS, logging/monitoring.
- **Free LLM tiers (Gemini free, Groq free, OpenRouter free) must not receive PHI.** Their terms typically allow use of inputs for service improvement and offer no BAA. Use them only with synthetic data (as configured now). For production healthcare use an LLM offering under a BAA (e.g. Azure OpenAI with an executed BAA) and disable data retention where available.
- Apply the minimum-necessary standard (already reflected in tool design), access logging (audit log), retention schedule, breach notification procedures and workforce training.
- The emergency keyword list and wording must be approved by clinical governance; the assistant must not give medical advice (enforced by prompt and guardrail, but requires ongoing evaluation).
- AI disclosure must be shown to patients (welcome message states it is a virtual assistant).
