# Provider-independent AI integration: assessment and plan

## 1. Existing architecture assessment

| Area | What exists today | Problem |
|---|---|---|
| AI call | `analyzer.py` calls one vendor SDK directly | Business logic is tied to one provider; switching needs code changes |
| Errors | `app.py` catches that vendor's own exception classes | Error handling is provider-specific and spread over two files |
| Output | The model's JSON goes straight to the user | Valid JSON is treated as correct; no type, format or business checks |
| Retry | None (only the SDK's hidden default) | No control over limits, backoff or which errors are retried |
| Fallback | None | One provider outage stops the feature |
| Storage | None | Nothing is persisted, so there is no transaction gate and no duplicate check |
| Trace | None | No correlation ID, no record of provider, attempts or result |
| Upload checks | Content type from the browser, 5 MB limit | The declared type is trusted; file content is not checked |
| Use cases | Medicine label and prescription photos | No pharmacy invoice or contract extraction; no PDF support |

**Reusable:** the upload size and type check (`app.py`), the JSON schema idea and the demo mode (`analyzer.py`), the public
endpoint `POST /api/analyze` and its response shape, and the upload page.

**Tightly coupled:** the vendor SDK import and the vendor exception types in both `analyzer.py` and `app.py`.

**Breaking-change risk:** `POST /api/analyze` is used by the page and by `curl` users. Its request and response must stay the same.

## 2. Proposed architecture

```mermaid
flowchart TD
    UI[Upload page / API client] --> API[FastAPI endpoints<br/>/api/analyze · /api/extract · /api/review · /api/executions]
    API --> FILES[File validation<br/>size, magic bytes, PDF active content]
    FILES --> SVC[Extraction service<br/>the workflow]
    SVC --> IDEM{Seen this file before?}
    IDEM -- yes --> OLD[Return the earlier result, no new AI call]
    IDEM -- no --> TYPE[Identify document type]
    TYPE --> GW
    subgraph GW[AI gateway: the neutral wrapper]
        ROUTE[Route by configuration<br/>primary + fallbacks that support the capability] --> RETRY[Bounded retry<br/>transient errors only, exponential backoff]
        RETRY --> ADAPTER
        ADAPTER[[Provider adapters<br/>Azure · OpenAI · Gemini · Anthropic · Local]]
        ADAPTER --> NORM[Normalise to the canonical schema<br/>and check the schema]
        NORM -- invalid --> FB[Safe fallback<br/>next compatible provider, each once]
        FB --> RETRY
    end
    NORM -- valid --> BIZ[Business validation]
    BIZ --> GATE{Transaction gate}
    GATE -- passes --> DB[(Trusted tables<br/>one atomic transaction)]
    GATE -- uncertain --> REVIEW[(Manual review queue)]
    GATE -- invalid --> REJECT[(Rejected, with reasons)]
    SVC -.-> TRACE[(Execution trace + structured logs<br/>redacted)]
```

### Layers

| Layer | Module | Knows about providers? |
|---|---|---|
| API | `app.py` | No |
| Workflow | `extraction/service.py` | No |
| Canonical schemas, normalisation, validation | `extraction/schemas.py`, `normalize.py`, `validation.py` | No |
| Transaction gate and storage | `extraction/gate.py` | No |
| Neutral wrapper | `ai/gateway.py`, `ai/contracts.py` | Only through the common interface |
| Adapters | `ai/providers/*.py` | Yes, each one knows only its own provider |
| Configuration | `ai/config.py` | Names and settings only |

Adding a provider = one new adapter file + one line in the registry. Nothing in the workflow, schemas or API changes.
This was done once already: the offline OCR provider (`ai/providers/local_ocr.py`) was added this way, after the rest was built.
Adding a document type (prescription) = one schema, its rules and its trusted table. The gateway and adapters did not change.

### Patterns used

- **Adapter:** each provider converts the common request to its own format and its answer back to the common response.
- **Strategy:** the routing table picks the provider order for each task from configuration.
- **Dependency injection:** the gateway gets its providers, retry policy and clock from outside, so tests use fakes.
- **Interface:** every adapter implements `AIProvider` (`name`, `capabilities`, `supports()`, `execute()`).

## 3. Key decisions

| Topic | Decision |
|---|---|
| Errors | Every adapter maps its errors to one `ProviderError` with a kind: transient, rate limited, timeout, auth, bad request, unsupported, refused, quota, invalid output, cancelled |
| Retry | Only transient, rate limited and timeout. At most `AI_MAX_ATTEMPTS` per provider. Backoff 0.5 s, 1 s, 2 s with jitter, capped, and a total deadline |
| No retry | Auth, bad request, quota, refused, unsupported. Invalid output is not retried on the same provider; it goes to fallback |
| Fallback | Next provider in the route that supports the capability and the file type. Each provider is tried once, so there is no loop |
| Fallback quality | Fallback answers pass the same checks. A fallback answer with any warning goes to review, never straight to trusted data |
| Schema | Canonical schemas are versioned Pydantic models (`prescription/1.0`, `pharmacy_invoice/1.0`, `contract/1.0`, `medicine_label/1.0`) |
| Gate | Schema errors and hard business errors: rejected. Doubtful results: review queue. Only clean results reach trusted tables, in one transaction |
| Duplicates | A file is identified by its SHA-256. The same file is never processed or stored twice. The same invoice number from the same pharmacy is sent to review |
| Secrets | Read from environment variables only; never logged |
| Privacy | Patient names are not extracted. Logs hold field names and statuses, never document values |
| Prompt injection | The document is treated as data; output is limited to the schema; text that looks like instructions is sent to review |
| Language | Python, async with `httpx`, matching the existing FastAPI app |

## 4. Implementation plan (incremental)

1. Add `ai/` (contracts, adapters, gateway) beside the old code. The old endpoint keeps working.
2. Move `analyzer.py` onto the gateway. Same request, same response, same HTTP status codes.
3. Add canonical schemas, normalisation and validation.
4. Add the transaction gate, storage, review queue and execution trace.
5. Add `POST /api/extract` for pharmacy invoices and contracts, and the review endpoints.
6. Tests for every step; run them after each step.
