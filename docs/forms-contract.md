# Voice/text → form extraction (two scenarios)

Goal: user speaks (browser speech-to-text) or types free text; the agent extracts structured fields and **patches them into a form**.
Further utterances are merged incrementally (corrections overwrite; lists append/dedupe). Required fields are tracked and the agent asks only for what is missing.
Extraction only: the agent never diagnoses, suggests drugs or invents values. Anything not said stays empty.

## Browser → API
`POST /api/forms/extract` (JWT; demo mode token is fine; rate limited)
```
{ "scenario": "CLINICAL" | "LOGISTICS", "transcript": string (1..8000), "current": object|null, "timeZoneId": string|null }
→ 200 {
  "scenario": "CLINICAL"|"LOGISTICS",
  "values":  object,                 // full merged form value (schema below), unknown fields omitted or null
  "patch":   object,                 // ONLY the fields set/changed by this utterance (same shape, deep partial)
  "missingRequired": string[],       // field paths, e.g. "patient_id", "medications[0].dose"
  "issues": [{ "field": string, "code": string, "message": string }],   // deterministic validation problems (bad pincode, bp out of range ...)
  "evidence": { "<fieldPath>": "short quote from the transcript" },
  "nextQuestion": string|null,       // ONE question for the most important missing required field
  "steps": [{ "name": "sanitize"|"extract"|"normalize"|"merge"|"validate", "status": "ok"|"skipped"|"failed", "ms": number, "detail": string|null }],
  "engine": "llm" | "rules",         // "rules" = deterministic regex fallback when the LLM is unavailable
  "model": string|null,
  "degraded": boolean                // true when the LLM failed and rules were used
}
```
Errors: RFC7807 as in api-contract.md (400 validation, 401, 429).

## API → agent service (header X-Agent-Key)
`POST {AGENT_URL}/v1/extract` with `{ scenario, transcript, current, timeZoneId }` → same response body as above.

## Schemas (snake_case, required marked *)
CLINICAL
```
patient_name*:string  patient_id*:string  age*:int(0..130)  sex*:"male"|"female"|"other"
chief_complaint*:string  duration*:string (as spoken, e.g. "3 days")
vitals: { bp_systolic:int(50..300), bp_diastolic:int(30..200) }       // "BP 120 over 80" → 120/80; systolic must be > diastolic
history: string[]                                                       // past medical history items
medications: [{ name*:string, dose*:string, frequency*:string, action: "start"|"continue"|"stop" }]
investigations: string[]
diagnosis: string                                                        // only if the clinician states it
follow_up_date: "YYYY-MM-DD"                                             // relative phrases ("after 2 weeks", "next Monday") resolved in timeZoneId
```
LOGISTICS
```
customer_name*  company*  contact_phone* (7-15 digits, optional +)  contact_email (valid email)
origin_city*  origin_pincode* (6 digits)  destination_city*  destination_pincode* (6 digits)
commodity*  package_type  package_count*:int>=1  weight_kg*:number>0  dimensions:string ("120x80x60 cm")
hazardous*:boolean   pickup_date*:"YYYY-MM-DD" (not in the past)  vehicle_type  insurance_required:boolean
```
Required-ness for medications: each listed medication needs name, dose, frequency (list itself optional). `missingRequired` uses paths like `medications[1].frequency`.

## Provenance / traceability (REQUIRED addition)
Every non-empty field in `values` must be explainable. Response gains `provenance` (keep `evidence` for compatibility = `{path: provenance[path].quote}`):
```
"provenance": { "<fieldPath>": {
   "value": any,                         // value as placed in the form
   "origin": "extracted" | "inferred" | "normalized" | "user_edit" | "carried",
       // extracted  = value appears literally in the spoken/typed text (quote contains it)
       // normalized = literal text transformed deterministically ("twelve"->12, "one twenty over eighty"->120/80, "BD"->"twice daily", sex "he/male"->male)
       // inferred   = derived, not literally stated ("tomorrow"/"next Monday"/"after 2 weeks" resolved to a date with the user's timezone, action 'start' implied by "put him on X", package_type from "cartons")
       // user_edit  = came from `current` and differs from anything this turn set: the user typed it by hand
       // carried    = value from an earlier turn, unchanged by this turn
   "quote": string|null,                 // exact substring of this turn's transcript (null for user_edit/carried)
   "start": int|null, "end": int|null,   // 0-based char offsets of `quote` in THIS turn's transcript, end exclusive. Computed by CODE (search of the quote), NEVER trusted from the LLM
   "line": int|null, "column": int|null, // 1-based line and column of `start` (lines split on \n); "lineEnd" optional if the span crosses lines
   "sentence": int|null,                 // 0-based sentence index within the turn
   "turn": int,                          // 1-based utterance counter for this form session (request field `turn`, see below); for carried/user_edit the turn where it was last set if known else null
   "method": "llm"|"rules"|"user"|"carry",
   "rule": string|null,                  // rules engine: rule id, e.g. "bp_over", "pincode", "relative_date"
   "model": string|null,                 // LLM model id when method=llm
   "confidence": number,                 // 0..1. rules: fixed per rule; llm: model-reported clamped; user_edit: 1
   "reason": string|null                 // REQUIRED for inferred/normalized: human-readable explanation, e.g. "'next Monday' resolved to 2026-12-21 in Asia/Kolkata (today is Mon 2026-12-14)"
}}
```
Request gains optional `turn` (int, 1-based; default 1) and optional `currentProvenance` (the previous response's `provenance`, echoed back by the client so `carried`/`user_edit` can be reported; fields whose current value differs from currentProvenance[path].value are `user_edit`).
Lists: one provenance entry per item, path like `history[0]`, `medications[1].dose`, `investigations[0]`.
Every populated field in `values` MUST have a provenance entry. A quote that cannot be located in the transcript → origin becomes "inferred" with start/end null and the reason says so (never invent offsets).
