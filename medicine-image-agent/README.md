# Medicine Image Agent and document extraction

Two features on one provider-independent AI layer:

1. **Medicine photo** (the original feature): upload a photo of a medicine strip, bottle, label or prescription and get
   the name, strength, dose, timing, duration, total quantity and warnings.
2. **Prescription, pharmacy invoice and contract extraction**: upload a PDF, photo or scan and get validated, structured
   data. Only data that passes every check is stored as trusted data.

> The medicine feature gives general information only. It is not medical advice. Always confirm with a doctor or pharmacist.

The design, the assessment of the old code and the plan are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

![Documents page](docs/documents-page.png)

## How a document is processed

```
upload -> file checks -> same file before? -> document type -> AI gateway -> canonical schema -> business rules
       -> transaction gate -> trusted tables | review queue | rejections        (every step written to the audit trail)
```

| Step | What happens | Code |
|---|---|---|
| File checks | Size, real type from the file's first bytes, no PDF scripts, actions, attachments or passwords, safe file name | `extraction/files.py` |
| Duplicate check | The SHA-256 of the file. The same file again returns the first result and makes no AI call | `extraction/gate.py` |
| Document type | Given by the user, or asked from a provider that offers classification | `extraction/service.py` |
| AI gateway | Picks providers from configuration, retries only transient errors, falls back to the next compatible provider | `ai/gateway.py` |
| Adapters | One per provider: authentication, request format, response and errors | `ai/providers/` |
| Canonical schema | Maps other field names to ours, converts amounts and dates, drops unknown fields, checks types and limits | `extraction/normalize.py`, `extraction/schemas.py` |
| Business rules | Prescription: not future-dated, not older than 30 days, strength present, directions say how often, same script ID not stored twice. Invoice: totals add up, no expired stock. Contract: dates in order. All: allowed currency, no instruction-like text, provider confidence | `extraction/validation.py` |
| Transaction gate | Errors: rejected. Doubts: review queue. Clean: trusted tables, in one transaction | `extraction/gate.py` |
| Audit trail | Correlation ID, provider, attempts, fallback, errors, schema status, findings, decision, duration | `extraction/observability.py` |

## Providers

| Provider | Name in config | Needs | Can do |
|---|---|---|---|
| Local rules (offline, demo and tests) | `local` | nothing | Text PDFs, classification, the medicine demo answer |
| Local OCR (offline, optional) | `local_ocr` | `pip install -r requirements-ocr.txt` | Photos and scans of prescriptions; label and value pairs with a confidence for each field |
| Azure AI Document Intelligence | `azure` | `AZURE_DI_ENDPOINT`, `AZURE_DI_KEY` | OCR, invoice and contract models |
| OpenAI | `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL` | All capabilities, images and PDFs |
| Google Gemini | `gemini` | `GEMINI_API_KEY`, `GEMINI_MODEL` | All capabilities, images and PDFs |
| Anthropic (used by the app before) | `anthropic` | `ANTHROPIC_API_KEY`, `MODEL_ID` | All capabilities, images and PDFs |

Choose them in `.env`:

```bash
AI_PROVIDER=azure
AI_FALLBACKS=openai,gemini
AI_ROUTES={"contract": ["openai", "gemini"]}   # optional, an order per task
AI_MAX_ATTEMPTS=3
```

An old `.env` with only `ANTHROPIC_API_KEY` and `MODEL_ID` still works as before. With no keys, the app uses `local` for
text PDFs and `local_ocr` for photos and scans (if installed). `local_ocr` was added as one new adapter file and one line in
`ai/config.py`, which shows how a new provider is added.

**Adding a provider:** write one adapter class that implements `AIProvider` and add one line to `ai/config.py`. Nothing
else changes.

## Retry, fallback and errors

| Error kind | Retried on the same provider | Moves to the fallback |
|---|---|---|
| transient (5xx, overloaded, network), rate limited, timeout | Yes, up to `AI_MAX_ATTEMPTS`, backoff 0.5 s, 1 s, 2 s (max 4 s), follows Retry-After | Yes, when retries run out |
| auth, quota, bad request, refused, unsupported | No | Yes |
| invalid output (not JSON, wrong schema, cut off) | No, it would cost money for the same answer | Yes |
| cancelled by the caller | No | No |

Each provider is tried at most once in a route, so fallback can never loop. A fallback answer passes the same checks,
and if it is incomplete or unclear it goes to review instead of being stored. When every provider fails, the answer
contains `provider`, `error_kind`, `error_code`, `error_message`, `attempts`, `retried` and `providers_tried`.

## API

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/analyze` | anyone | Medicine photo. Same request and answer as before |
| POST | `/api/extract` | uploader or reviewer | Prescription, pharmacy invoice or contract (`file`, optional `document_type`) |
| GET | `/api/review` | reviewer | Open review items |
| POST | `/api/review/{id}` | reviewer | `{"approve": true, "corrections": {...}, "note": "..."}` or `{"approve": false}` |
| GET | `/api/executions/{correlation_id}` | reviewer | The audit trail of one request |
| GET | `/api/providers` | anyone | Configured providers and order, never keys |
| GET | `/api/samples`, `/samples/{name}` | anyone | The synthetic sample documents (off with `SHOW_SAMPLES=off`) |

Tokens are set in `API_TOKENS`, for example `abc123:uploader,xyz789:reviewer`, and sent as `Authorization: Bearer <token>`.
Without tokens, uploads are open (local demo) and the review endpoints are closed. `OPEN_UPLOADS=on` keeps uploads open while
reviews still need the reviewer token (demo only). Send `X-Correlation-ID` to use your own ID.

Pages: `/` for medicine photos, `/documents` for prescriptions, invoices and contracts, with sample documents to try, the
extracted data, every check, the execution path (each provider call) and the review queue.

## Run locally

```bash
cd medicine-image-agent
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-ocr.txt   # or requirements.txt without the offline OCR
cp .env.example .env                  # optional: add provider keys and API_TOKENS
uvicorn app:app --reload              # http://127.0.0.1:8000 and http://127.0.0.1:8000/documents
python -m pytest -q                   # 78 tests
```

```bash
curl -F "file=@strip.jpg" http://127.0.0.1:8000/api/analyze
curl -H "Authorization: Bearer abc123" -F "file=@samples/pharmacy_invoice_good.pdf" http://127.0.0.1:8000/api/extract
```

Demo with the review queue (the reviewer token is typed in the page):

```bash
API_TOKENS="my-review-token:reviewer" OPEN_UPLOADS=on uvicorn app:app
```

## Sample documents

All samples are synthetic and marked as test data. `python samples/make_samples.py` makes them again (needs Pillow).
The expected result of each one is in `samples/expected.json`, and a test checks all of them.

| File | Expected result |
|---|---|
| `rx_clean.png`, `rx_clean.pdf` | Accepted: a clean e-prescription (photo read by OCR, PDF read as text) |
| `rx_two_medicines.png` | Accepted: a different layout with two medicines |
| `rx_low_quality_scan.jpg` | Accepted or review: tilted, blurred and grainy; OCR confidence decides |
| `rx_old.png` | Review: older than 30 days |
| `rx_future_date.png` | Rejected: dated in the future |
| `rx_missing_prescriber.png` | Rejected: the prescriber ID is mandatory |
| `rx_unclear_directions.png` | Review: "As advised" does not say how often |
| `rx_injection.png` | Review: the directions contain an instruction to the AI |
| `rx_duplicate_of_clean.png` | Review after `rx_clean.png`: the same script ID again, so it could be dispensed twice |
| `pharmacy_invoice_good.pdf` | Accepted and stored with its two lines |
| `pharmacy_invoice_wrong_total.pdf` | Review: subtotal plus tax does not equal the total |
| `pharmacy_invoice_missing_number.pdf` | Rejected: invoice number is mandatory |
| `pharmacy_invoice_injection.pdf` | Review: the pharmacy name contains an instruction to the AI |
| `contract_good.pdf` | Accepted with both parties |
| `contract_bad_dates.pdf` | Rejected: the contract ends before it starts |

## Where to get more test data

1. **Make it (recommended).** Edit `RX_SAMPLES` or `SAMPLES` in `samples/make_samples.py` and run it. You choose every value,
   so you know the right answer, and there is no real patient data.
2. **Public datasets.** Check the licence and that the data is anonymised before you use it:
   - Contracts: CUAD (Contract Understanding Atticus Dataset), about 500 commercial contracts.
   - Invoices and receipts: SROIE (ICDAR 2019) and CORD, scanned receipts with labelled fields.
   - Prescriptions: search Kaggle or Hugging Face for "doctor prescription images". Use only anonymised or synthetic ones.
3. **Real documents from the pharmacy.** Only with permission and after removing names, phone numbers and addresses.
   Never put real patient documents in the repository.

## Security and privacy

- Credentials only from environment variables; they are never logged or returned. `.env` is not committed.
- Logs and the audit trail hold steps, statuses, codes and timings, not document values. Keys, tokens, emails and phone numbers are masked.
- Patient names are not extracted, and unknown fields such as a patient name are dropped before storage.
- The prompt tells providers to treat the document as data; the output is limited to the schema; instruction-like text is sent to review.
- Trusted tables are written only by the gate, in one transaction, with database checks (`total_amount > 0`, unique invoice per pharmacy).

## Tests

78 tests with mocked provider APIs (no network): each adapter's request, authentication, response and error mapping;
provider switching; bounded retry; permanent and transient errors; timeout; fallback, skipped incompatible providers and
fallback failure; no fallback loop; invalid JSON; cancellation; schema normalisation and versions; missing fields;
business rules; transaction rollback; duplicate files and duplicate invoices; manual review; the audit trail; file checks;
redaction; that logs hold no document values; prescription rules and OCR label pairing; every sample document giving its
expected result; and the HTTP API, including the unchanged `/api/analyze`.

## Remaining limitations

- The real provider adapters are tested against mocked APIs only; they still need a run with real keys.
- The `local` provider reads only text PDFs with "Label: value" lines. `local_ocr` reads printed photos and scans whose
  labels it knows; handwriting and unknown layouts need a real provider.
- OCR can confuse similar letters (for example I and l in an ID). The field confidence and the review queue are the safety net.
- Uploads are scanned for risky PDF features, not by an antivirus.
- SQLite is used for the demo. A shared server needs a server database; the gate logic stays the same.
- Access control is token based with two roles; a real deployment should use the company's identity provider.
- `/api/analyze` now also checks the image's real type, so a non-image file renamed to `.png` gets a 400 instead of reaching the AI.

## Project structure

```
medicine-image-agent/
├── app.py               # FastAPI: endpoints, tokens, correlation ID
├── analyzer.py          # Medicine photo feature, now through the gateway
├── ai/
│   ├── contracts.py     # Common request, response, capabilities, errors, provider interface
│   ├── gateway.py       # Neutral wrapper: routing, bounded retry, fallback
│   ├── config.py        # Providers and routing from environment variables
│   └── providers/       # local, local_ocr, azure, openai, gemini, anthropic adapters
├── extraction/
│   ├── files.py         # Upload checks
│   ├── schemas.py       # Canonical, versioned schemas
│   ├── normalize.py     # Schema-to-schema transformation
│   ├── validation.py    # Business rules
│   ├── gate.py          # Transaction gate, storage, review queue
│   ├── observability.py # Correlation ID, JSON logs, redaction
│   └── service.py       # The workflow
├── static/              # index.html (medicine), documents.html (prescriptions, invoices, contracts)
├── samples/             # Synthetic sample documents, expected results and their generator
├── docs/ARCHITECTURE.md # Assessment, diagram, decisions, plan
└── tests/               # 78 tests
```
