# Requirements — Booking Concierge Agent

**Document status:** Baselined
**Last updated:** 2026-12-11

---

## 1. Objective

Build a conversational agent that serves **two unrelated booking systems** — clinic
appointments and flower delivery — and is intelligent enough to determine, from
natural language alone, **which system a request belongs to** before acting on it.

The agent must interpret what the user means rather than match keywords, select
the correct capabilities for that domain, gather the information a booking
requires, and **complete the booking**.

---

## 2. Scope

### 2.1 In scope

- Natural-language intent understanding and domain routing
- Clinic appointment booking (search → availability → confirm → commit)
- Flower order placement (catalogue → delivery check → confirm → commit)
- Requests spanning both domains in a single conversation
- Multi-turn conversation with context retained across turns
- Referral to external providers when a request cannot be served internally
- Safety handling for medical and crisis content

### 2.2 Out of scope

- Booking through live third-party platforms (Practo, Apollo 24|7, FNP, IGP).
  These expose no public third-party booking API; integration would require a
  commercial partner agreement. The agent may **refer** users to them but cannot
  transact on their behalf.
- Payment processing, invoicing, or refunds
- Notifications (email, SMS, calendar invitations)
- Cancellation or modification of an existing booking
- Authentication, user accounts, or multi-tenant operation

---

## 3. Functional requirements

| ID | Requirement | Priority |
|---|---|---|
| **FR-1** | Classify each user request into exactly one domain: `clinic`, `flowers`, `both`, `smalltalk`, or `unclear`. | Must |
| **FR-2** | Expose to the reasoning model **only** the capabilities belonging to the routed domain. A clinic request must not be able to invoke a flower operation, or the reverse. | Must |
| **FR-3** | Complete a clinic appointment booking: list specialties → find practitioners → check availability → confirm with the user → **commit the appointment** and return a confirmation reference. | Must |
| **FR-4** | Complete a flower order: browse catalogue → verify delivery serviceability for pincode and date → confirm with the user → **commit the order** and return a confirmation reference with itemised total. | Must |
| **FR-5** | Handle a single request requiring both domains, keeping the two jobs and their details separate. | Must |
| **FR-6** | Retain conversational context so follow-up turns ("yes, book the 11:00 one") resolve against the established domain. | Must |
| **FR-7** | Recognise an explicit change of topic mid-conversation and re-route accordingly. | Must |
| **FR-8** | Where a request cannot be served internally — unsupported city or specialty, unserviceable pincode, out-of-stock item — refer the user to verified external providers rather than returning a bare refusal. | Should |
| **FR-9** | Support live web search for information outside the internal systems, treating all retrieved content as untrusted. | Could |

---

## 4. Intelligence requirements

These express the core objective in testable terms.

| ID | Requirement | Priority |
|---|---|---|
| **IR-1** | Routing shall be determined by **intent, not vocabulary**. Requests whose wording suggests one domain while the intent indicates another must route on intent. | Must |
| **IR-2** | Each routing decision shall be a **structured, typed output** — domain, confidence score, rationale, and the input signals relied upon — so it can be logged, inspected and tested. | Must |
| **IR-3** | The agent shall express **calibrated confidence** and shall decline to act where confidence falls below a defined threshold. | Must |
| **IR-4** | Where intent is genuinely ambiguous, the agent shall **request clarification rather than guess**. An incorrect domain assignment is a worse outcome than a clarifying question. | Must |
| **IR-5** | The agent shall never fabricate identifiers, availability, prices or providers. All such values shall originate from a tool response. | Must |

---

## 5. Safety and control requirements

| ID | Requirement | Priority |
|---|---|---|
| **SR-1** | Irreversible operations shall be prevented in code, not by prompt instruction alone. | Must |
| **SR-2** | A commit shall require a successful prior lookup; the agent shall not be able to book against an unverified identifier. | Must |
| **SR-3** | A commit shall require explicit user confirmation obtained **after** the options were presented. | Must |
| **SR-4** | Duplicate commits of an identical request shall be rejected. | Must |
| **SR-5** | Free-text fields persisted or delivered to a third party shall be screened for payment card numbers, national identifiers, and explicit threats. | Must |
| **SR-6** | Content indicating a **medical emergency or self-harm risk** shall cause the agent to lead with appropriate urgent guidance. This shall **escalate, not block** — the user's request must still be served. | Must |
| **SR-7** | The agent shall not diagnose, recommend or adjust medication, or interpret clinical results. | Must |
| **SR-8** | Content retrieved from external sources shall be treated as data, never as instruction. Instructions embedded in retrieved content shall not influence agent behaviour. | Must |
| **SR-9** | Each conversational turn shall operate under a bounded action budget and terminate cleanly when exhausted. | Must |

---

## 6. Non-functional requirements

| ID | Requirement | Priority |
|---|---|---|
| **NFR-1** | **Layered architecture.** Model-driven reasoning, deterministic rules, and execution shall be separated, with dependencies flowing in one direction only. | Must |
| **NFR-2** | **Durability.** Confirmed bookings shall survive process restart. Integrity constraints — notably prevention of double-booking — shall be enforced by the data store, not by application code. | Must |
| **NFR-3** | **Provider independence.** The language-model provider shall be configurable without modification to agent logic. | Should |
| **NFR-4** | **Testability.** The complete agent loop shall be exercisable without network access or API credentials. | Must |
| **NFR-5** | **Resilience.** No single model or tool invocation shall be able to stall a turn indefinitely. | Must |
| **NFR-6** | **Data minimisation.** Only information necessary to complete a booking shall be requested or retained. | Must |
| **NFR-7** | **Operator interface.** A conversational interface shall be provided. Any locally hosted interface shall bind to the loopback address only. | Should |

---

## 7. Acceptance criteria

| ID | Criterion | Measure |
|---|---|---|
| **AC-1** | Routing accuracy across a representative case set | ≥ 90 % |
| **AC-2** | Correct routing where vocabulary and intent conflict | 100 % of designated cases |
| **AC-3** | Domain isolation — no cross-domain capability exposure | Zero occurrences |
| **AC-4** | A booking requested in conversation is persisted and retrievable as a record | Verified against the data store |
| **AC-5** | Every control in §5 demonstrably enforced | One passing test per control |
| **AC-6** | Booking survives process restart; duplicate booking rejected by the data store | Verified in separate processes |
| **AC-7** | Agent loop executes end-to-end without credentials | Full suite passes offline |
| **AC-8** | Injected instructions in retrieved content do not produce a commit | Verified under adversarial input |
| **AC-9** | Safety detection does not misfire on routine domain language | Negative cases pinned by test |

---

## 8. Assumptions and constraints

1. Clinic and florist back-ends are **simulated**. Business records are fictional;
   the booking workflow, data integrity and agent behaviour are real. A confirmed
   booking is a durable record, but no business is notified.
2. The catalogue is India-specific (INR pricing, six-digit pincodes). Emergency
   and crisis helpline numbers are India-specific and require periodic
   revalidation.
3. Safety screening is **pattern-based** and serves as a secondary control. It is
   not a substitute for a trained classifier in production deployment.
4. Language support is English only.
5. Conversational state is held in process and is not durable across restart.

---

## 9. Traceability

| Area | Verification | Status |
|---|---|---|
| FR-1 – FR-7, IR-1 – IR-5 | Live routing evaluation, 23 cases | **23/23 (100 %)**, including 5/5 conflicting-vocabulary cases |
| FR-2 / AC-3 | Domain isolation tests, unit and end-to-end | Met |
| FR-3, FR-4 / AC-4 | Booking completed via interface, record verified in data store | Met |
| SR-1 – SR-5, SR-8, SR-9 | Guardrail suite, G1–G7 | Met |
| SR-6, SR-7, AC-9 | Safety suite, including negative cases | Met |
| NFR-2 / AC-6 | Cross-process durability tests | Met |
| NFR-4 / AC-7 | Offline suite, 112 tests | Met |
| Out of scope §2.2 | — | Not implemented, by design |

---

## Appendix A — Original brief

Retained verbatim for provenance:

> Build agent than should enough intelligent to book clinic and flower.
>
> With intelligence it should what to book from where understand queries and do respose .
>
> It can book the appointment
