# Tool and Provider Contracts

| Item | Value |
|---|---|
| Status | Draft for review (Stage 2) |
| Date | 2026-12-11 |
| Related | [agent-workflows.md](agent-workflows.md), [technical-specification.md](technical-specification.md) |

---

## 1. Three layers

```text
Graph node ──▶ Domain tool (app/domains/<d>/tools.py)        what the workflow calls
                   │
                   ▼
              Booking Engine (app/booking/)                   gates every side effect
                   │
                   ▼
              Provider adapter (app/integrations/adapters/)   vendor API ↔ standard contract
```

- **Domain tools** are typed Python functions registered in the Domain Registry. Graph nodes call them. The LLM does not call them directly.
- **Side-effect tools** can only be called through `BookingEngine.execute_operation(...)`. That function checks the confirmation, permissions and idempotency first.
- **Adapters** know one vendor. Domain code never imports a vendor client.

---

## 2. Tool contract (required for every tool)

Each tool is declared with a `ToolSpec` and checked at startup (registry validation fails fast if a field is missing).

```python
class SideEffect(StrEnum):
    NONE = "NONE"                    # read only
    RESERVING = "RESERVING"          # hold / release: reversible, time-limited
    TRANSACTIONAL = "TRANSACTIONAL"  # create / update / cancel / payment

class RetryPolicy(BaseModel):
    max_attempts: int
    base_delay_ms: int
    max_delay_ms: int
    jitter: bool = True
    retry_on: list[ErrorCode]
    safe_after_ambiguous_timeout: bool   # True only if provider idempotency or lookup-by-reference exists

class ToolSpec(BaseModel):
    name: str                        # "florist.search_products"
    domain: str
    description: str
    capability: Capability           # SEARCH, GET_AVAILABILITY, GET_QUOTE, HOLD, ...
    input_model: type[BaseModel]
    output_model: type[BaseModel]
    permissions: set[Permission]     # e.g. {"booking:create"}
    side_effect: SideEffect
    requires_confirmation: bool      # True for every TRANSACTIONAL tool (enforced)
    timeout_ms: int
    retry: RetryPolicy
    idempotency: Literal["none", "natural", "key_required"]
    verification: Literal["none", "provider_lookup", "provider_webhook_plus_lookup"]
    error_codes: list[ErrorCode]
    compensation: str | None         # name of the compensating tool, e.g. "florist.cancel_order"
```

Startup rules (enforced in code):

- `side_effect == TRANSACTIONAL` ⇒ `requires_confirmation`, `idempotency == "key_required"`, and `verification != "none"`.
- Tool permissions are checked server-side for the acting user on every call.

---

## 3. Standard error codes

| Code | Meaning | Retry? |
|---|---|---|
| `INVALID_INPUT` | Input failed schema or domain rule | No → clarify |
| `UNAUTHORIZED` / `FORBIDDEN` | Auth failure | No |
| `NOT_FOUND` | Booking/product/doctor not found | No |
| `PRODUCT_UNAVAILABLE` | Out of stock / not deliverable | No → alternatives |
| `DOCTOR_UNAVAILABLE` / `SLOT_TAKEN` | No slot / slot gone | No → alternatives |
| `AVAILABILITY_EXPIRED` | Hold or quote expired | No → rediscover + reconfirm |
| `PRICE_CHANGED` | Quote differs from approved | No → reconfirm |
| `OUT_OF_SERVICE_AREA` | Address not served | No → clarify / other provider |
| `RATE_LIMITED` | Provider 429 | Yes, after `Retry-After` |
| `PROVIDER_UNAVAILABLE` | 5xx / connection refused **before** request sent | Yes (read ops); other provider |
| `TIMEOUT_AMBIGUOUS` | Request may have reached the provider | **No blind retry** → reconcile |
| `PROVIDER_REJECTED` | Definite business rejection | No |
| `UNSUPPORTED_CAPABILITY` | Adapter lacks the capability | No → other provider / path |
| `PAYMENT_DECLINED` | Definite decline | No → user action |
| `PAYMENT_STATE_UNKNOWN` | Payment result unknown | No → reconcile |
| `VERIFICATION_MISMATCH` | Provider record ≠ approved details | No → human |
| `BUDGET_EXCEEDED` | Turn limits hit | No → respond / human |
| `UNTRUSTED_DATA_REJECTED` | Provider data failed validation | No → skip item, log |

---

## 4. Provider adapter contract

`app/integrations/contracts/` defines provider-neutral Pydantic models. Every adapter implements the subset it declares.

```python
class Capability(StrEnum):
    SEARCH = "SEARCH"; GET_AVAILABILITY = "GET_AVAILABILITY"; GET_QUOTE = "GET_QUOTE"
    HOLD = "HOLD"; RELEASE_HOLD = "RELEASE_HOLD"
    CREATE_BOOKING = "CREATE_BOOKING"; GET_BOOKING = "GET_BOOKING"
    UPDATE_BOOKING = "UPDATE_BOOKING"; RESCHEDULE_BOOKING = "RESCHEDULE_BOOKING"
    CANCEL_BOOKING = "CANCEL_BOOKING"; VERIFY_BOOKING = "VERIFY_BOOKING"
    LOOKUP_BY_CLIENT_REFERENCE = "LOOKUP_BY_CLIENT_REFERENCE"
    WEBHOOKS = "WEBHOOKS"

class AdapterCapabilities(BaseModel):
    supported: set[Capability]
    idempotency_key_supported: bool
    hold_ttl_seconds: int | None
    max_page_size: int
    rate_limit_per_minute: int
    api_version: str

class ProviderAdapter(Protocol):
    provider_key: str
    domain: str
    is_mock: bool
    def capabilities(self) -> AdapterCapabilities: ...
    async def search(self, req: SearchRequest, ctx: CallContext) -> Page[SearchResult]: ...
    async def get_availability(self, req: AvailabilityRequest, ctx: CallContext) -> AvailabilityResult: ...
    async def get_quote(self, req: QuoteRequest, ctx: CallContext) -> Quote: ...
    async def hold(self, req: HoldRequest, ctx: CallContext) -> Hold: ...
    async def release_hold(self, hold_ref: str, ctx: CallContext) -> None: ...
    async def create_booking(self, req: CreateBookingRequest, ctx: CallContext) -> ProviderBookingResult: ...
    async def get_booking(self, provider_ref: str, ctx: CallContext) -> ProviderBookingRecord: ...
    async def find_by_client_reference(self, client_ref: str, ctx: CallContext) -> ProviderBookingRecord | None: ...
    async def update_booking(self, req: UpdateBookingRequest, ctx: CallContext) -> ProviderBookingResult: ...
    async def reschedule_booking(self, req: RescheduleRequest, ctx: CallContext) -> ProviderBookingResult: ...
    async def cancel_booking(self, req: CancelRequest, ctx: CallContext) -> ProviderBookingResult: ...
    def verify_webhook(self, headers: Mapping[str, str], body: bytes) -> WebhookEvent: ...
```

An unsupported method raises `UnsupportedCapability`. The engine checks `capabilities()` **before** calling, so this is only a safety net.

### `CallContext`

`request_id`, `tenant_id`, `idempotency_key` (side effects only), `client_reference` (= `booking_operations.id`), `deadline`, `trace context`. Adapters send the idempotency key and client reference to the provider when the provider supports them.

### Standard result for side effects

```python
class ProviderBookingResult(BaseModel):
    outcome: Literal["ACCEPTED", "PENDING", "REJECTED"]   # never "CONFIRMED": that comes from verify
    provider_reference: str | None
    raw_status: str                    # vendor status text (untrusted, stored redacted)
    rejection_code: ErrorCode | None
```

### Shared adapter behaviour (`app/integrations/adapters/base.py`)

- httpx async client with connect/read timeouts from `ToolSpec.timeout_ms`.
- Per-provider token-bucket rate limiter + circuit breaker (opens after 5 failures in 60 s, half-open after 30 s).
- Retries **only for read capabilities**, or for side effects where `safe_after_ambiguous_timeout` is true. Exponential backoff with full jitter.
- Error mapping: vendor errors → standard `ErrorCode`. A timeout after the request body was sent → `TIMEOUT_AMBIGUOUS`.
- Pagination helper (cursor or page) up to `max_page_size` and a total cap.
- Response validation: every vendor response is parsed into Pydantic. Unknown or invalid fields are dropped; invalid items are skipped with `UNTRUSTED_DATA_REJECTED`. Text fields are length-capped and stripped of control characters.
- Auth: credentials loaded from the secret manager by `secret_ref` at call time. Never logged.

### Mock adapters (dev/test only)

`app/integrations/providers/mock/`: `mock_florist_a`, `mock_florist_b`, `mock_clinic_a`, `mock_payments`.

- Deterministic seeded data (catalog, doctors, slots).
- **Fault injection** set per test: `unavailable`, `slow`, `timeout_before_send`, `timeout_after_commit` (booking created but response lost), `price_change`, `slot_taken`, `webhook_out_of_order`, `verify_mismatch`.
- References look like `MOCK-FLR-000123`. The UI shows a "Test provider" badge for `is_mock` providers.
- Loading a mock adapter when `APP_ENV=production` raises an error at startup.

---

## 5. Domain tool catalogue (initial)

`T` = TRANSACTIONAL, `R` = RESERVING, `N` = NONE (read only). Timeouts are defaults.

### Florist (`app/domains/florist/tools.py`)

| Tool | Cap. | SE | Permission | Timeout | Retry | Idempotency | Verification | Compensation |
|---|---|---|---|---|---|---|---|---|
| `florist.search_products` | SEARCH | N | `booking:search` | 5 s | 3× | none | none | — |
| `florist.check_product_availability` | GET_AVAILABILITY | N | `booking:search` | 5 s | 3× | none | none | — |
| `florist.check_delivery_availability` | GET_AVAILABILITY | N | `booking:search` | 5 s | 3× | none | none | — |
| `florist.validate_address` | — (address adapter) | N | `booking:search` | 5 s | 2× | none | none | — |
| `florist.get_quote` | GET_QUOTE | N | `booking:search` | 5 s | 3× | none | none | — |
| `florist.hold_items` | HOLD | R | `booking:create` | 8 s | 2× (idempotent key) | key_required | none | `florist.release_hold` |
| `florist.release_hold` | RELEASE_HOLD | R | `booking:create` | 8 s | 3× | key_required | none | — |
| `florist.place_order` | CREATE_BOOKING | T | `booking:create` | 15 s | 0 by default; 2× only if provider idempotency | key_required | provider_lookup | `florist.cancel_order` |
| `florist.update_order` | UPDATE_BOOKING | T | `booking:update` (owner) | 15 s | as above | key_required | provider_lookup | manual |
| `florist.cancel_order` | CANCEL_BOOKING | T | `booking:cancel` (owner) | 15 s | as above | key_required | provider_lookup | none |
| `florist.track_order` | GET_BOOKING | N | `booking:read` (owner) | 5 s | 3× | none | none | — |

### Doctor (`app/domains/doctor/tools.py`)

| Tool | Cap. | SE | Permission | Timeout | Retry | Idempotency | Verification | Compensation |
|---|---|---|---|---|---|---|---|---|
| `doctor.search_doctors` | SEARCH | N | `booking:search` | 5 s | 3× | none | none | — |
| `doctor.list_specialties` | SEARCH | N | `booking:search` | 5 s | 3× | none | none | — (cacheable 24 h) |
| `doctor.get_slots` | GET_AVAILABILITY | N | `booking:search` | 5 s | 3× | none | none | — |
| `doctor.hold_slot` | HOLD | R | `booking:create` | 8 s | 2× | key_required | none | `doctor.release_slot` |
| `doctor.release_slot` | RELEASE_HOLD | R | `booking:create` | 8 s | 3× | key_required | none | — |
| `doctor.book_appointment` | CREATE_BOOKING | T | `booking:create` | 15 s | 0 by default | key_required | provider_lookup | `doctor.cancel_appointment` |
| `doctor.reschedule_appointment` | RESCHEDULE_BOOKING | T | `booking:update` (owner) | 15 s | 0 by default | key_required | provider_lookup | manual |
| `doctor.cancel_appointment` | CANCEL_BOOKING | T | `booking:cancel` (owner) | 15 s | 0 by default | key_required | provider_lookup | none |
| `doctor.get_appointment` | GET_BOOKING | N | `booking:read` (owner) | 5 s | 3× | none | none | — |

### Shared (`app/booking/`, `app/integrations/`)

| Tool | SE | Notes |
|---|---|---|
| `payments.authorize` | T | Tokenized method only. Amount = approved total. Idempotency key `{booking_id}:PAYMENT_AUTHORIZE:{version}`. |
| `payments.capture` | T | Only after booking `CONFIRMED`. |
| `payments.void` | T | Booking failed before capture. Policy-allowed, automatic. |
| `payments.refund` | T | Needs a policy rule or human/user approval. Never automatic by default. |
| `geo.geocode` / `geo.resolve_near_me` | N | "Near me" needs a location the user has shared in this session or saved as a preference. |
| `time.resolve` | N | Pure function. No network. |

---

## 6. Domain module contract

Each domain package exports one `DomainModule` and registers it. **Core code never imports a domain package by name.** Domains are loaded from config `ENABLED_DOMAINS=florist,doctor`, which maps to `app.domains.<id>`.

```python
class DomainDescriptor(BaseModel):
    domain_id: str
    description: str
    sensitivity: Literal["STANDARD", "MEDICAL"]
    actions: dict[Action, Capability | list[Capability]]   # intent mapping
    input_schemas: dict[Action, type[BaseModel]]            # required inputs per action
    tools: list[ToolSpec]
    permissions: dict[Action, set[Permission]]
    adapters: list[str]                                     # provider_keys supported
    payment_policy: Literal["NONE", "AUTHORIZE_THEN_CAPTURE"]
    recovery: RecoveryCapabilities                          # e.g. alternatives strategy available
    verification: Literal["provider_lookup", "provider_webhook_plus_lookup"]
    workflow: WorkflowTemplate                              # stages per action

class DomainModule(Protocol):
    descriptor: DomainDescriptor
    def validate_inputs(self, action: Action, inputs: dict) -> ValidationResult: ...
    def material_fields(self, details: dict) -> dict: ...          # input for details_hash
    def build_search(self, inputs: dict) -> SearchRequest: ...
    def to_options(self, results: list[SearchResult]) -> list[Option]: ...
    def confirmation_summary(self, booking: BookingView) -> ConfirmationSummary: ...
    def find_alternatives(self, failed: BookingView, err: ErrorCode) -> SearchRequest | None: ...
    def compare_with_provider(self, booking: BookingView, record: ProviderBookingRecord) -> VerifyResult: ...
    def llm_hints(self) -> DomainPromptHints: ...                   # short, static text for `understand`
```

Adding a domain = a new package `app/domains/<id>/` + adapters + the config entry. No change in `core/`, `orchestration/` or `booking/`. An architecture test enforces this (see the spec, testing strategy).
