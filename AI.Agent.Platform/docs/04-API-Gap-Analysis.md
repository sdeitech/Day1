# 04 – Business API Gap Analysis

**No real clinic or Flourish API documentation has been provided.** Both agents run against clearly labelled
**mock systems with synthetic data** (`MockClinicApiClient`, `MockFlourishApiClient`). Setting `Agents:<Agent>:Mode=Live`
deliberately fails at startup until a real adapter exists, and the API refuses to start in `Production` while any mock is active.
Every transaction produced today is a **DEMO** transaction and is labelled as such in replies, UI and the database (`IsDemo`).

The C# interfaces in `Agent.Clinic/Integration/ClinicContracts.cs` and `Agent.Flourish/Integration/FlourishContracts.cs`
are the *proposed* contracts. A real adapter is a typed `HttpClient` implementing the same interface.

## Clinic system – information required
| Capability | Proposed operation | Questions for the clinic system owner |
|---|---|---|
| Auth | OAuth2 client credentials | Token endpoint, scopes, rotation, IP allow-listing? |
| Locations / specialties / providers | `GET clinics`, `GET specialties`, `GET providers?specialty&clinic` | Source of truth? Provider schedules per location? |
| Appointment types | `GET appointment-types?specialty` | New-patient rules, durations, pre-requisites? |
| Patient verification | `POST patients/verify {lastName, dob, phoneLast4}` | Approved verification factors? OTP/SMS available? Lockout policy? |
| Registration | `POST patients` | Is online registration permitted? Required fields? Duplicate detection? |
| Availability | `GET slots?provider|specialty&from&to` | Real-time? Hold/reservation API? Time zones? |
| Book | `POST appointments` + `Idempotency-Key` header | **Idempotency supported?** Atomic slot locking? Error codes for "slot taken"? |
| Reschedule / cancel | `PUT appointments/{id}/slot`, `POST appointments/{id}/cancel` | Cut-off windows, fees, policies? |
| Status / lookup | `GET appointments/{id}`, `GET patients/{id}/appointments` | Ownership enforcement server-side? |
| Reconciliation | `GET appointments?idempotencyKey=` | Needed to resolve timeouts safely – available? |
| Notifications | – | Does the clinic system send confirmations, or should the platform (email/SMS provider)? |

## Flourish – business rules and API required
The Flourish business model was not provided; the mock assumes a florist/plant shop **for demonstration only**.

| Capability | Proposed operation | Open questions |
|---|---|---|
| Catalogue | `GET products?query&category`, `GET products/{id}` | Real catalogue, variants, images, availability by location? |
| Inventory | `GET inventory/{variantId}` | Real-time? Reservations at checkout? |
| Customer | `POST customers/verify` | Account model, guest checkout allowed? |
| Cart | server-side cart with version | Does Flourish own carts, or should the platform? |
| Pricing | `POST quotes {cartId, discountCode, deliveryOptionId}` | Tax engine, discount rules, currency, rounding |
| Delivery | `POST addresses/validate`, `GET delivery-options?addressId` | Zones, cut-off times, same-day rules |
| Orders | `POST orders` + `Idempotency-Key`, `GET orders/{id}`, `POST orders/{id}/cancel` | Cancellation window, refund rules, status model |
| Payment | hosted session + signed webhook | **Payment provider (Stripe/Adyen/…)?** PCI scope, refunds, webhook signing scheme |

## Integration standards already implemented (for real adapters)
- `IHttpClientFactory` + `Microsoft.Extensions.Http.Resilience` (timeouts, retries with jitter, circuit breaker); retries must be restricted to safe methods for business APIs (`DisableForUnsafeHttpMethods`).
- Correlation id propagated (`X-Correlation-ID`) and traced via OpenTelemetry.
- Error mapping to `BusinessRuleException(code, message)`; timeouts → reconciliation by idempotency key.
- Secrets from User Secrets / Key Vault only; base URLs from configuration (administrators cannot configure arbitrary destinations).
