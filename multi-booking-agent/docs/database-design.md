# Database Design

PostgreSQL 16 schema, constraints, transaction boundaries and retention.

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2) |
| Date | 2026-12-11 |
| Migrations | Alembic, one revision per phase change |
| Related | [technical-specification.md](technical-specification.md), [security.md](security.md) |

---

## 1. General rules

- **Primary keys:** `UUID` (v7, time-ordered) generated in the app.
- **Timestamps:** `timestamptz`, always stored in **UTC**. Scheduling and delivery rows also keep the IANA `timezone` text (for example `Asia/Kolkata`).
- **Tenant isolation:** every business table has `tenant_id` (FK → `tenants`). Every query filters on `tenant_id`. PostgreSQL Row-Level Security (RLS) is enabled on user-data tables in Phase 8 as a second safety layer.
- **Money:** `amount_minor BIGINT` + `currency CHAR(3)`. No floats.
- **Status columns:** `TEXT` + `CHECK` constraint listing the allowed values (easier to evolve than PG enums).
- **Optimistic locking:** `version INTEGER` on rows that change state (`bookings`, `booking_operations`, `payment_transactions`).
- **Soft data, hard rules:** state transitions are done only by the Booking Engine. The DB constraints back up the code.
- **Sensitive fields:** encrypted at application level (AES-GCM via `cryptography`, key from the secret manager) and stored as `BYTEA`. Marked `-- ENC` below.
- **Schemas:** `app` (business tables), `langgraph` (checkpointer tables, created by the library's `setup()`).

---

## 2. Entity overview

```text
tenants ─┬─< users ─┬─< conversations ─┬─< messages
         │          │                  └── workflow_runs (thread ↔ conversation)
         │          ├─< user_preferences
         │          └─< payment_methods (tokens only)
         │
         ├─< bookings ─┬─< booking_items
         │   (group)   ├─< booking_events          (append-only history)
         │             ├─< booking_confirmations
         │             ├─< booking_operations ──< tool_execution_logs
         │             ├─< availability_holds
         │             ├─< payment_transactions
         │             ├─< reconciliation_jobs
         │             └─< human_interventions
         │
         ├─< idempotency_records
         ├─< audit_logs
         └─< llm_usage_logs

domain_registry ─< providers ─< provider_capabilities
providers ─< provider_webhook_events
outbox_jobs (job queue + outbox)
langgraph.* (checkpoints: owned by langgraph-checkpoint-postgres)
```

---

## 3. Tables

Only the key columns are shown. Every table also has `created_at` and (where it is updated) `updated_at`.

### 3.1 Identity

**tenants**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| name | text | |
| status | text | CHECK in (`ACTIVE`,`SUSPENDED`) |
| data_retention_days | int | per-tenant override |

**users**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid FK | |
| external_subject | text | OIDC `sub` |
| email_hash | bytea | for lookup; the email itself is kept by the identity provider |
| display_name | text | |
| roles | text[] | `customer`, `support_agent`, `admin` |
| timezone | text | IANA |
| locale | text | |
| | | UNIQUE (`tenant_id`, `external_subject`) |

**user_preferences**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, user_id | uuid FK | |
| domain | text NULL | NULL = global |
| key | text | e.g. `default_delivery_address_id`, `preferred_language` |
| value | jsonb | validated against a per-key Pydantic schema |
| consent_source | text | `explicit_user_save` |
| | | UNIQUE (`user_id`, `domain`, `key`) |

Preferences are only used to *pre-fill*. They are **never** approval for a booking.

**payment_methods**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, user_id | uuid FK | |
| provider_key | text | payment provider |
| provider_token | bytea -- ENC | tokenized reference only. **No PAN/CVV ever.** |
| brand, last4, exp_month, exp_year | text/int | display only |
| status | text | `ACTIVE`,`REMOVED` |

### 3.2 Conversation memory

**conversations**: `id`, `tenant_id`, `user_id`, `status` (`OPEN`,`CLOSED`), `title`, `last_activity_at`.
Index: (`tenant_id`, `user_id`, `last_activity_at DESC`).

**messages**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, conversation_id | uuid FK | |
| role | text | `user`,`assistant`,`system_event` |
| content_redacted | text | the copy used for LLM context and display |
| content_encrypted | bytea -- ENC NULL | original, if it held sensitive data |
| payload | jsonb | structured cards (options, confirmation) |
| client_message_id | text | from the frontend, for dedup |
| | | UNIQUE (`conversation_id`, `client_message_id`) |

**workflow_runs**: one row per graph turn.
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | the `run_id` returned to the client |
| tenant_id, conversation_id | uuid FK | |
| thread_id | text | = conversation_id |
| trigger | text | `USER_MESSAGE`,`SELECTION`,`CONFIRMATION`,`HUMAN_DECISION`,`RECONCILIATION`,`WEBHOOK` |
| status | text | `QUEUED`,`RUNNING`,`WAITING_USER`,`WAITING_HUMAN`,`COMPLETED`,`FAILED` |
| plan_version | int | |
| started_at, finished_at | timestamptz | |
| error_code | text NULL | |

**workflow_checkpoints → decision:** we do **not** create our own checkpoint table. `langgraph-checkpoint-postgres` owns `langgraph.checkpoints`, `checkpoint_blobs`, `checkpoint_writes` and `checkpoint_migrations`. `workflow_runs` links them to business data. Checkpoints are cleaned up by a retention job (§7).

### 3.3 Domains and providers

**domain_registry**: synced from code at startup; code is the source of behaviour.
| Column | Type | Notes |
|---|---|---|
| domain_id | text PK | `florist`, `doctor` |
| descriptor_version | text | from code |
| enabled | bool | per tenant via `tenant_domain_settings` (later) |
| sensitivity | text | `STANDARD`,`MEDICAL` |
| descriptor | jsonb | capabilities, actions, schemas (for docs/admin view) |

**providers**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| domain_id | text FK | |
| provider_key | text UNIQUE | `mock_florist_a` |
| adapter_class | text | dotted path |
| is_mock | bool | **must be false in production** (startup check) |
| status | text | `ACTIVE`,`DISABLED` |
| config | jsonb | non-secret settings. Secrets live in the secret manager, referenced by name. |
| webhook_secret_ref | text | secret name, not value |

**provider_capabilities**: (`provider_id`, `capability`) PK, plus `supported bool`, `limits jsonb` (rate limit, page size, hold TTL), `idempotency_supported bool`, `lookup_by_client_reference bool`.

### 3.4 Bookings (source of truth)

**bookings**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, user_id | uuid FK | |
| conversation_id | uuid FK NULL | |
| booking_group_id | uuid NULL | multi-intent saga group |
| previous_booking_id | uuid FK NULL | recovery attempt chain |
| domain_id | text FK | |
| provider_id | uuid FK NULL | set once selected |
| status | text | lifecycle (17 states, see spec §11) |
| payment_status | text | separate machine |
| version | int | +1 on every material change |
| details | jsonb | domain material details (validated by domain schema) |
| details_hash | char(64) | SHA-256 of canonical material fields |
| sensitive_details | bytea -- ENC NULL | e.g. doctor "reason for visit" |
| scheduled_start_utc, scheduled_end_utc | timestamptz NULL | appointment / delivery window |
| timezone | text | IANA |
| total_amount_minor, currency | bigint, char(3) NULL | |
| provider_reference | text NULL | **only set from a verified provider record** |
| verified_at | timestamptz NULL | |
| expires_at | timestamptz NULL | for drafts / options |

Constraints and indexes:
- CHECK: `status = 'CONFIRMED'` ⇒ `provider_reference IS NOT NULL AND verified_at IS NOT NULL`.
- UNIQUE (`provider_id`, `provider_reference`) WHERE `provider_reference IS NOT NULL`.
- Index (`tenant_id`, `user_id`, `created_at DESC`); index (`status`) WHERE status in the in-flight states.

**booking_items**: `id`, `booking_id`, `item_type` (`PRODUCT`,`DELIVERY_FEE`,`TAX`,`APPOINTMENT`), `provider_item_ref`, `description`, `quantity`, `unit_amount_minor`, `total_amount_minor`, `currency`, `attributes jsonb`.

**booking_events**: append-only.
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, booking_id | uuid FK | |
| seq | int | UNIQUE (`booking_id`, `seq`) |
| event_type | text | `STATUS_CHANGED`,`PAYMENT_STATUS_CHANGED`,`DETAILS_CHANGED`,`CONFIRMATION_*`,`OPERATION_*`,`WEBHOOK_APPLIED`,`HUMAN_DECISION` |
| from_status, to_status | text NULL | |
| actor_type | text | `user`,`system`,`worker`,`provider_webhook`,`support_agent` |
| actor_id | text | |
| reason_code | text | |
| data | jsonb | redacted |
| request_id | text | trace link |

No `UPDATE`/`DELETE` grant on this table for the app role.

**booking_confirmations**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, booking_id | uuid FK | |
| booking_version | int | |
| details_hash | char(64) | |
| summary_snapshot | jsonb | exactly what the user was shown |
| total_amount_minor, currency | | |
| terms_snapshot | jsonb | cancellation / change conditions |
| status | text | `PENDING`,`APPROVED`,`REJECTED`,`SUPERSEDED`,`EXPIRED`,`CONSUMED` |
| approved_by_user_id | uuid NULL | |
| approved_at, expires_at, consumed_at | timestamptz | |
| approval_channel | text | `web_confirm_button` |
| | | UNIQUE (`booking_id`, `booking_version`) WHERE status in (`PENDING`,`APPROVED`) |

**booking_operations**: every external side effect.
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | also sent to the provider as the client reference |
| tenant_id, booking_id | uuid FK | |
| operation_type | text | `HOLD`,`RELEASE_HOLD`,`CREATE`,`UPDATE`,`RESCHEDULE`,`CANCEL`,`PAYMENT_AUTHORIZE`,`PAYMENT_CAPTURE`,`PAYMENT_VOID`,`PAYMENT_REFUND` |
| booking_version | int | |
| confirmation_id | uuid FK NULL | required for side-effect types (CHECK) |
| idempotency_key | text | `{booking_id}:{operation_type}:{booking_version}` |
| status | text | `PENDING`,`IN_PROGRESS`,`SUCCEEDED`,`FAILED`,`UNKNOWN`,`NEEDS_RECONCILIATION` |
| attempt | int | |
| request_snapshot, response_snapshot | jsonb | redacted |
| provider_reference | text NULL | |
| error_code | text NULL | |
| version | int | |
| | | UNIQUE (`booking_id`, `operation_type`, `booking_version`) |
| | | UNIQUE (`idempotency_key`) |
| | | Partial UNIQUE (`booking_id`) WHERE status = `IN_PROGRESS` → at most one in-flight op per booking |

**availability_holds**: `id`, `booking_id`, `provider_id`, `provider_hold_ref`, `status` (`ACTIVE`,`RELEASED`,`EXPIRED`,`CONVERTED`), `expires_at`. Index on (`status`, `expires_at`) for the expiry job.

### 3.5 Payments

**payment_transactions**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, booking_id | uuid FK | |
| payment_method_id | uuid FK | |
| type | text | `AUTHORIZE`,`CAPTURE`,`VOID`,`REFUND` |
| status | text | `PENDING`,`SUCCEEDED`,`FAILED`,`UNKNOWN` |
| amount_minor, currency | | |
| confirmation_id | uuid FK | the approval it is bound to |
| provider_payment_ref | text NULL | |
| idempotency_key | text UNIQUE | |
| version | int | |

`bookings.payment_status` is derived from these rows by the engine: `NOT_REQUIRED`,`PENDING_AUTHORIZATION`,`AUTHORIZED`,`CAPTURED`,`VOIDED`,`REFUND_PENDING`,`REFUNDED`,`FAILED`,`UNKNOWN`.

### 3.6 Reliability

**idempotency_records**: API-level dedup for client requests.
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id, user_id | uuid FK | |
| scope | text | endpoint name, e.g. `POST /confirmations/approve` |
| key | text | `Idempotency-Key` header |
| request_hash | char(64) | same key + different body → 409 |
| status | text | `IN_PROGRESS`,`COMPLETED` |
| response_code, response_body | int, jsonb | replayed on repeat |
| expires_at | timestamptz | 24 h |
| | | UNIQUE (`tenant_id`, `user_id`, `scope`, `key`) |

**outbox_jobs**: job queue and transactional outbox.
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| tenant_id | uuid | |
| job_type | text | `RUN_GRAPH_TURN`,`RECONCILE_OPERATION`,`PROCESS_WEBHOOK`,`EXPIRE_HOLDS`,`SEND_REMINDER` |
| dedup_key | text NULL | UNIQUE where not null |
| payload | jsonb | IDs only |
| status | text | `READY`,`RUNNING`,`DONE`,`FAILED`,`DEAD` |
| run_after | timestamptz | backoff scheduling |
| attempts, max_attempts | int | |
| locked_by, locked_until | text, timestamptz | lease; expired leases are re-claimed |
| last_error | text | |
Index (`status`, `run_after`). Jobs past `max_attempts` → `DEAD` (dead-letter) + alert.

**reconciliation_jobs**: `id`, `booking_id`, `operation_id`, `reason` (`TIMEOUT_AMBIGUOUS`,`WEBHOOK_CONFLICT`,`VERIFY_MISMATCH`,`PAYMENT_UNKNOWN`), `status` (`OPEN`,`RESOLVED`,`ESCALATED`), `attempts`, `next_attempt_at`, `resolution jsonb`.

**provider_webhook_events**
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| provider_id | uuid FK | |
| provider_event_id | text | |
| event_type | text | |
| provider_event_time | timestamptz | |
| signature_valid | bool | |
| payload | jsonb | redacted copy |
| status | text | `RECEIVED`,`PROCESSED`,`IGNORED_STALE`,`FAILED` |
| | | UNIQUE (`provider_id`, `provider_event_id`) → replay-safe |

**human_interventions**: `id`, `tenant_id`, `booking_id`, `operation_id NULL`, `reason_code`, `summary`, `evidence jsonb`, `status` (`OPEN`,`IN_REVIEW`,`RESOLVED`), `assigned_to`, `decision`, `decision_note`, `decided_by`, `decided_at`.

### 3.7 Observability

**tool_execution_logs**: `id`, `tenant_id`, `run_id`, `booking_id NULL`, `operation_id NULL`, `tool_name`, `provider_id`, `side_effect` (bool), `status`, `error_code`, `duration_ms`, `attempt`, `request_id`. No raw payloads (only redacted summaries).

**llm_usage_logs** (added; needed for the cost-per-booking metric): `id`, `tenant_id`, `run_id`, `node`, `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `stop_reason`, `duration_ms`, `estimated_cost_minor`.

**audit_logs**: append-only. `id`, `tenant_id`, `actor_type`, `actor_id`, `action` (for example `BOOKING_APPROVED`, `PREFERENCE_DELETED`, `HUMAN_DECISION`, `ADMIN_VIEW_BOOKING`), `target_type`, `target_id`, `ip_hash`, `request_id`, `data jsonb` (redacted). No update/delete grant.

---

## 4. Transaction boundaries

Each line is **one** DB transaction.

| # | Operation | Writes together |
|---|---|---|
| T1 | Receive user message | `messages` + `idempotency_records` + `outbox_jobs(RUN_GRAPH_TURN)` + `workflow_runs(QUEUED)` |
| T2 | Lifecycle transition | `SELECT … FOR UPDATE` on `bookings` → check transition table → update `status`, `version` → insert `booking_events` |
| T3 | Request confirmation | `booking_confirmations(PENDING)` + supersede older pending/approved rows + booking → `AWAITING_USER_CONFIRMATION` + event |
| T4 | Approve confirmation (API) | Check hash/version/expiry/owner → confirmation `APPROVED` + `audit_logs` + `outbox_jobs(RUN_GRAPH_TURN)` |
| T5 | Authorize gate | Confirmation `CONSUMED` + booking → `READY_TO_EXECUTE` + `booking_operations(PENDING)` + event |
| T6 | Before the provider call | Operation `PENDING → IN_PROGRESS` (commit **before** calling the provider) |
| T7 | After the provider call | Operation → `SUCCEEDED`/`FAILED`/`UNKNOWN` + booking transition + event (+ `reconciliation_jobs` + outbox job if UNKNOWN) |
| T8 | Verify | Booking → `CONFIRMED` + `provider_reference` + `verified_at` + event (+ outbox `PAYMENT_CAPTURE` job) |
| T9 | Webhook receipt | `provider_webhook_events` insert (unique) + `outbox_jobs(PROCESS_WEBHOOK)` |

Provider/network calls **never** happen inside an open DB transaction.

---

## 5. Concurrency

- Booking row lock (`FOR UPDATE`) for each transition. Plus the `version` check, so stale writers fail.
- The partial unique index allows only one `IN_PROGRESS` operation per booking.
- The unique `(booking_id, operation_type, booking_version)` key stops a second create for the same approved version, even with two workers.
- Job claims use `FOR UPDATE SKIP LOCKED` with a lease (`locked_until`).
- A graph thread runs in at most one worker at a time: an advisory lock on `hashtext(thread_id)` is held while the turn runs.

---

## 6. Migrations plan

| Revision | Phase | Contents |
|---|---|---|
| 0001 | 1 | tenants, users, conversations, messages, workflow_runs, domain_registry, providers, provider_capabilities, audit_logs, outbox_jobs |
| 0002 | 3 | bookings, booking_items, booking_events, booking_confirmations, booking_operations, idempotency_records |
| 0003 | 4 | availability_holds, payment_methods, payment_transactions |
| 0004 | 6 | reconciliation_jobs, tool_execution_logs, llm_usage_logs |
| 0005 | 7 | provider_webhook_events |
| 0006 | 8 | human_interventions, RLS policies, grants (no update/delete on append-only tables) |
| — | 1 | LangGraph checkpoint tables via `PostgresSaver.setup()` (run in a dedicated migration step) |

Each migration is tested with: upgrade on an empty DB → downgrade → upgrade again.

---

## 7. Data retention (defaults, configurable per tenant)

| Data | Default | Action |
|---|---|---|
| Messages (content) | 180 days | delete encrypted content, keep redacted stub |
| LangGraph checkpoints | 30 days after the conversation closes | delete |
| Doctor `sensitive_details` | 90 days after the appointment | crypto-shred (delete the field) |
| Bookings, events, payments | 7 years (finance/audit, to confirm per country) | keep, minimal PII |
| Webhook payloads | 90 days | delete payload, keep metadata |
| Tool/LLM logs | 90 days | delete |
| Audit logs | 7 years | keep |

Final values depend on the deployment country (open question in [security.md](security.md)).
