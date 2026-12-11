"""Initial MVP schema: identity, conversations, bookings, operations, payments, jobs, logs.

Also creates the `mock_providers` schema, which simulates the external provider systems
(dev/test only; clearly separated from business tables).

Revision ID: 0001
"""
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

BOOKING_STATUSES = (
    "DRAFT", "COLLECTING_REQUIREMENTS", "SEARCHING", "AVAILABILITY_CHECKED", "OPTIONS_PRESENTED",
    "AWAITING_USER_CONFIRMATION", "READY_TO_EXECUTE", "EXECUTING", "PENDING_PROVIDER_CONFIRMATION",
    "VERIFYING", "CONFIRMED", "FAILED", "CANCELLED", "EXPIRED", "UNKNOWN", "NEEDS_RECONCILIATION",
    "NEEDS_HUMAN_INTERVENTION",
)
PAYMENT_STATUSES = (
    "NOT_REQUIRED", "PENDING_AUTHORIZATION", "AUTHORIZED", "CAPTURED", "VOIDED",
    "REFUND_PENDING", "REFUNDED", "FAILED", "UNKNOWN",
)


def _in(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


UPGRADE_SQL = f"""
CREATE TABLE tenants (
    id uuid PRIMARY KEY,
    name text NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    external_subject text NOT NULL,
    display_name text NOT NULL,
    roles text[] NOT NULL DEFAULT '{{customer}}',
    timezone text NOT NULL DEFAULT 'UTC',
    locale text NOT NULL DEFAULT 'en',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, external_subject)
);

CREATE TABLE payment_methods (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    user_id uuid NOT NULL REFERENCES users(id),
    provider_key text NOT NULL,
    provider_token text NOT NULL,          -- tokenized reference only, never card numbers
    brand text NOT NULL,
    last4 text NOT NULL,
    is_mock boolean NOT NULL,
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REMOVED')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conversations (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    user_id uuid NOT NULL REFERENCES users(id),
    status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_activity_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_conversations_user ON conversations (tenant_id, user_id, last_activity_at DESC);

CREATE TABLE workflow_runs (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    conversation_id uuid NOT NULL REFERENCES conversations(id),
    trigger text NOT NULL CHECK (trigger IN ('USER_MESSAGE','SELECTION','CONFIRMATION','REJECTION','BOOKING_ACTION')),
    event jsonb NOT NULL,
    status text NOT NULL CHECK (status IN ('QUEUED','RUNNING','COMPLETED','FAILED')),
    error_code text,
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz
);

CREATE TABLE messages (
    id uuid PRIMARY KEY,
    seq bigint GENERATED ALWAYS AS IDENTITY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    conversation_id uuid NOT NULL REFERENCES conversations(id),
    role text NOT NULL CHECK (role IN ('user','assistant','system_event')),
    content text NOT NULL,
    payload jsonb,
    client_message_id text,
    run_id uuid REFERENCES workflow_runs(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (conversation_id, client_message_id)
);
CREATE INDEX ix_messages_conv_seq ON messages (conversation_id, seq);

CREATE TABLE bookings (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    user_id uuid NOT NULL REFERENCES users(id),
    conversation_id uuid REFERENCES conversations(id),
    booking_group_id uuid,
    previous_booking_id uuid REFERENCES bookings(id),
    domain_id text NOT NULL,
    provider_key text,
    status text NOT NULL CHECK (status IN ({_in(BOOKING_STATUSES)})),
    payment_status text NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (payment_status IN ({_in(PAYMENT_STATUSES)})),
    version integer NOT NULL DEFAULT 1,
    inputs jsonb NOT NULL DEFAULT '{{}}',
    details jsonb NOT NULL DEFAULT '{{}}',
    details_hash text,
    options jsonb,
    options_set_id uuid,
    title text,
    scheduled_start_utc timestamptz,
    timezone text,
    total_amount_minor bigint,
    currency text,
    provider_reference text,
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_confirmed_requires_verification
        CHECK (status <> 'CONFIRMED' OR (provider_reference IS NOT NULL AND verified_at IS NOT NULL))
);
CREATE UNIQUE INDEX ux_bookings_provider_ref ON bookings (provider_key, provider_reference)
    WHERE provider_reference IS NOT NULL;
CREATE INDEX ix_bookings_user ON bookings (tenant_id, user_id, created_at DESC);

CREATE TABLE booking_events (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    seq integer NOT NULL,
    event_type text NOT NULL,
    from_status text,
    to_status text,
    actor_type text NOT NULL,
    actor_id text,
    reason_code text,
    data jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (booking_id, seq)
);

CREATE TABLE booking_confirmations (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    operation_type text NOT NULL CHECK (operation_type IN ('CREATE','UPDATE','RESCHEDULE','CANCEL')),
    booking_version integer NOT NULL,
    details_hash text NOT NULL,
    proposed_details jsonb NOT NULL,
    summary jsonb NOT NULL,
    total_amount_minor bigint,
    currency text,
    status text NOT NULL CHECK (status IN ('PENDING','APPROVED','REJECTED','SUPERSEDED','EXPIRED','CONSUMED')),
    approved_by_user_id uuid REFERENCES users(id),
    approved_at timestamptz,
    consumed_at timestamptz,
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_one_open_confirmation ON booking_confirmations (booking_id, operation_type, booking_version)
    WHERE status IN ('PENDING','APPROVED');

CREATE TABLE booking_operations (
    id uuid PRIMARY KEY,                   -- also sent to the provider as client reference
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    confirmation_id uuid NOT NULL UNIQUE REFERENCES booking_confirmations(id),
    operation_type text NOT NULL CHECK (operation_type IN ('CREATE','UPDATE','RESCHEDULE','CANCEL')),
    booking_version integer NOT NULL,
    idempotency_key text NOT NULL UNIQUE,
    status text NOT NULL CHECK (status IN ('PENDING','IN_PROGRESS','SUCCEEDED','FAILED','UNKNOWN','NEEDS_RECONCILIATION')),
    attempt integer NOT NULL DEFAULT 0,
    provider_reference text,
    error_code text,
    proposed_details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (booking_id, operation_type, booking_version)
);
CREATE UNIQUE INDEX ux_one_inflight_operation ON booking_operations (booking_id) WHERE status = 'IN_PROGRESS';

CREATE TABLE payment_transactions (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    payment_method_id uuid NOT NULL REFERENCES payment_methods(id),
    confirmation_id uuid NOT NULL REFERENCES booking_confirmations(id),
    type text NOT NULL CHECK (type IN ('AUTHORIZE','CAPTURE','VOID','REFUND')),
    status text NOT NULL CHECK (status IN ('PENDING','SUCCEEDED','FAILED','UNKNOWN')),
    amount_minor bigint NOT NULL,
    currency text NOT NULL,
    provider_payment_ref text,
    idempotency_key text NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_records (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    user_id uuid NOT NULL REFERENCES users(id),
    scope text NOT NULL,
    key text NOT NULL,
    request_hash text NOT NULL,
    response_code integer NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    UNIQUE (tenant_id, user_id, scope, key)
);

CREATE TABLE outbox_jobs (
    id uuid PRIMARY KEY,
    tenant_id uuid REFERENCES tenants(id),
    job_type text NOT NULL CHECK (job_type IN ('RUN_GRAPH_TURN','RECONCILE_OPERATION')),
    dedup_key text UNIQUE,
    payload jsonb NOT NULL,
    status text NOT NULL DEFAULT 'READY' CHECK (status IN ('READY','RUNNING','DONE','DEAD')),
    run_after timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 5,
    locked_by text,
    locked_until timestamptz,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_outbox_ready ON outbox_jobs (status, run_after);

CREATE TABLE reconciliation_jobs (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    operation_id uuid NOT NULL UNIQUE REFERENCES booking_operations(id),
    reason text NOT NULL,
    status text NOT NULL CHECK (status IN ('OPEN','RESOLVED','ESCALATED')),
    attempts integer NOT NULL DEFAULT 0,
    resolution jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
    id uuid PRIMARY KEY,
    tenant_id uuid REFERENCES tenants(id),
    actor_type text NOT NULL,
    actor_id text,
    action text NOT NULL,
    target_type text,
    target_id text,
    data jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tool_execution_logs (
    id uuid PRIMARY KEY,
    tenant_id uuid,
    booking_id uuid,
    operation_id uuid,
    tool_name text NOT NULL,
    provider_key text,
    side_effect boolean NOT NULL,
    status text NOT NULL,
    error_code text,
    duration_ms integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE llm_usage_logs (
    id uuid PRIMARY KEY,
    tenant_id uuid,
    node text NOT NULL,
    model text NOT NULL,
    input_tokens integer,
    output_tokens integer,
    stop_reason text,
    duration_ms integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- MOCK PROVIDER SYSTEMS (dev/test only). Simulates external florist/clinic/payment APIs.
-- ---------------------------------------------------------------------------
CREATE SCHEMA mock_providers;
CREATE SEQUENCE mock_providers.ref_seq START 1000;
CREATE TABLE mock_providers.records (
    provider_reference text PRIMARY KEY,
    provider_key text NOT NULL,
    client_reference text NOT NULL,
    idempotency_key text NOT NULL,
    status text NOT NULL,
    details jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider_key, idempotency_key)
);
CREATE TABLE mock_providers.applied_changes (
    provider_key text NOT NULL,
    idempotency_key text NOT NULL,
    provider_reference text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (provider_key, idempotency_key)
);
CREATE TABLE mock_providers.faults (
    provider_key text NOT NULL,
    mode text NOT NULL,
    remaining integer NOT NULL,
    PRIMARY KEY (provider_key, mode)
);
"""

DOWNGRADE_SQL = """
DROP SCHEMA IF EXISTS mock_providers CASCADE;
DROP TABLE IF EXISTS llm_usage_logs, tool_execution_logs, audit_logs, reconciliation_jobs, outbox_jobs,
    idempotency_records, payment_transactions, booking_operations, booking_confirmations, booking_events,
    bookings, messages, workflow_runs, conversations, payment_methods, users, tenants CASCADE;
"""


def upgrade() -> None:
    op.execute(UPGRADE_SQL)


def downgrade() -> None:
    op.execute(DOWNGRADE_SQL)
