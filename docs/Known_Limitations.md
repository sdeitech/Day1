# Known Limitations

## Successful live conversations: observed repeatedly, but tool-calling reliability varies by model and by turn

The LLM-driven conversation loop (`core.agent.Agent.handle_message`,
exercised via `cli.py` or `webapp.py`) was run against **two real,
live cloud providers** in this environment (Anthropic, via
`LLM_MODEL=anthropic/claude-sonnet-5-5`, and OpenAI, via
`LLM_MODEL=openai/gpt-5`), each with a placeholder API key, confirming
the network integration is genuine (each returned that provider's own
real authentication error, not a canned/mocked response). Neither
produced a *successful* conversation, since no valid cloud key was
available in this environment.

That gap was closed using the **local Ollama** integration added to
`docker-compose.yml`/`backend/.env.example`: no API key is needed at
all. Two local models were tried, both via the real web API against
all four domains (not just unit tests) — see Test_Cases_and_Results.md
for full transcripts:

- **`llama3.2:1b`** (the bundled default): too small to reliably follow
  the tool-calling system prompt at all. It never invoked
  `search_clinics`/`get_doctors` even when the user's message plainly
  named a clinic and specialization, and hallucinated
  placeholder-looking slot values and a fabricated confirmation URL.
- **`llama3.1:8b`**: substantially more capable — it genuinely drove a
  **complete, verified, real booking** in the florist domain
  (`ORD-13588DDA`, confirmed independently via a real `get_order_details`
  call in a later turn, not just the chat text) with correct real tool
  calls throughout (real OpenStreetMap florist search, the disclosed
  bouquet placeholder, a real delivery-slot check, real approval
  gating). But reliability still varies **by domain and by turn, with
  the same model**, across two separate rounds of testing:
  - In the hotel domain, it initially failed to resolve "today"/"tomorrow"
    to a real date at all (fixed — see `core/agent.py`'s injected
    current-date instruction, which this very testing surfaced and
    which is now covered generically for every domain). A later,
    separate issue of the same kind was also found and fixed the same
    way: it didn't convert informal times ("8pm") to the 24-hour
    `HH:MM` format tools require, causing a real validation failure
    that the model then covered with fabricated alternative times. A
    generic "convert times to 24-hour format yourself before calling"
    instruction was added to the same place; reverified afterward — a
    real "8pm"/"7:30pm" request correctly became `20:00`/`19:30` before
    the tool call, and the resulting unavailable/available responses
    were genuine, not fabricated.
  - In the clinic domain, across two independent test runs, the same
    pattern reproduced: `search_clinics` and `get_doctors` were called
    for real and worked correctly, but `check_appointment_availability`
    was reliably skipped in favor of a **hallucinated** result (e.g.
    "fully booked, try 11am or 2pm" with no real tool call behind it).
    In one run, the model also tried calling `book_appointment` directly
    without real approval — correctly **blocked by `PolicyEngine`**,
    which the model then relayed back to the user as its own rejection
    message, proving the guardrail holds even when the model attempts
    to bypass the proper flow.
  - In the food domain, across two independent test runs: `search_restaurants`
    and `get_menu_item` consistently worked for real, but the final
    step did not. In the first run, it **falsely claimed "The order has
    been placed"** when `place_order` was never actually invoked at all —
    `booking_status`/`booking_reference` stayed `None`. In the second
    run (after the time-format fix, with a real, genuine
    `check_delivery_slot` call correctly showing `available` for
    `19:30`), it went further: `place_order` **was** actually called this
    time, and genuinely returned `status: "failed"` — yet the model's
    chat reply still said **"Your order has been successfully placed!"**,
    directly contradicting the real, logged outcome
    (`execution_status: "failed"` in the audit log). This is a more
    serious variant of the same failure: not merely skipping a tool
    call, but narrating a false outcome for a tool call that *did* run
    and *did* fail.
  - Separately, in the clinic and florist domains, it twice emitted a
    malformed, fake tool-call-looking JSON blob as plain chat text
    (once citing `search_delivery_slots`, once `get_doctors` with
    missing required arguments — neither a real call) before recovering
    and issuing a real tool call on a later turn.

The code path itself is not at fault in any of these — the identical
`Agent`/`Runner`/tool-execution/`PolicyEngine` code is what the
scripted-model tests (`tests/test_guardrails.py`) exercise
deterministically, and what both the cloud-provider auth-error tests
and the florist domain's real completed booking proved reaches a real
API and executes correctly end-to-end. **The safety property held in
every single case above, including every hallucination and the false
"successfully placed" claim**: regardless of what the model claimed in
prose, `TaskState.execution_status` never showed `"confirmed"` unless
a real tool genuinely ran and genuinely succeeded — `PolicyEngine`
blocked a premature `book_appointment` attempt in the clinic domain
outright, and every false success claim is falsifiable by anyone who
checks the real state or audit log (as this testing did) rather than
trusting the chat text. This is the architecture working as designed
(state is the source of truth, never the LLM's prose) even when the
model confidently, repeatedly reports the opposite of what actually
happened.

What remains open: a model that is *consistently* reliable across
every domain and every turn was not found in this environment with
only `llama3.2:1b`/`llama3.1:8b` available locally and no valid cloud
key. A larger or more thoroughly tool-tuned model (a bigger local
model, or any real cloud-provider key) would be the next thing to try.
Deployments using a model at this capability level should not surface
the raw chat reply as a claim of success/failure without also checking
the real `TaskState`/order-lookup tool — exactly what the frontend's
state panel already does, and what any integration should do too.

## Real place search, but no real scheduling/inventory system anywhere

Finding a clinic, hotel, florist, or restaurant is now genuinely real
(live OpenStreetMap search), and hotel weather is genuinely real (live
Open-Meteo) — see Architecture_Design.md's Integration Layer table and
Test_Cases_and_Results.md's live-call evidence. What is **not** real,
because no free (or realistically any) public API exposes it: a
specific clinic's doctor roster, a specific florist's bouquet catalog,
a specific restaurant's menu, a specific hotel's room inventory,
real-time appointment/delivery/room availability for an arbitrary
business, or actually creating a booking/order on an arbitrary
business's behalf. These remain a disclosed, rule-based simulation —
procedural (e.g. generic business hours), never a fabricated named
person, product, or price. Bookings/orders are held in process memory
and are lost when the process exits — there is no persistent
datastore. The one real exception is the clinic domain's optional
Calendly integration, which only works for clinics that actually use
Calendly (see below).

## Google Custom Search integration has never been run against the real API

`integrations/google_search.py` (used by every domain's optional
`web_search` tool) makes genuine HTTP calls to Google's Custom Search
JSON API, gated on
`GOOGLE_SEARCH_API_KEY`/`GOOGLE_SEARCH_CSE_ID` — but no Google Cloud
project or Programmable Search Engine was available in this
environment, so unlike the OpenStreetMap/Open-Meteo integrations
(which *were* verified live), this one has only been exercised via
monkeypatched unit tests, never a real call. If you configure it and
the real API's response shape differs from what this module assumes,
that is the first place to look.

## Confirmation detection is a simple keyword match

`core.agent.Agent._maybe_record_approval` recognizes a small, fixed set
of yes/no phrases rather than using the LLM to interpret arbitrary
confirmation language (e.g. "sure, go for it"). This was a deliberate
simplicity/safety trade-off: the code-level booking gate must be
driven by an unambiguous, auditable signal rather than an LLM's
interpretation of intent, per the standard's "no blind implementation"
and "explicit approval before booking" requirements. A more permissive
parser could be added, but should still feed the same explicit gate.

## Single active domain per process

One `core.agent.Agent` instance serves one domain for the lifetime of the
conversation; there is no mid-conversation switch between, e.g., clinic
and hotel booking in the same session. This matches the assignment's
scope ("implement ONE complete use case end-to-end") while still
making all three available via `--domain`/`BOOKING_AGENT_DOMAIN`.

## Only 2 of LiteLLM's 100+ providers were actually exercised

The agent is architecturally provider-agnostic (see
Framework_Selection.md and Architecture_Design.md) and a unit test
confirms arbitrary LiteLLM model strings construct correctly
(`tests/test_guardrails.py::test_agent_accepts_arbitrary_litellm_model_strings`),
but only Anthropic and OpenAI were actually run against their real
endpoints in this environment (with placeholder keys — see
Test_Cases_and_Results.md). Google Gemini, Azure OpenAI, Cohere, Groq,
Mistral, and LiteLLM's many other supported providers were not
individually tried; a provider-specific quirk (a different tool-call
format edge case, a rate limit, a region restriction) could in
principle surface only with that provider, and would not have been
caught here.

## The "has an LLM credential" check is a best-effort heuristic

`Settings.has_llm_credential` (`config.py`) checks `LLM_API_KEY` and a
fixed list of common provider env var names to fail fast with a clear
error when none are set. It is not exhaustive: a provider LiteLLM
supports but not in that list will still work correctly if its key is
set (the check would just be unable to confirm it in advance), and the
check cannot verify a key is *valid* — only that *some* recognized
variable is non-empty. A real network call (as happened in testing
above) is still required to find out whether a given key actually
works.

## No automated security scan executed

Static analysis beyond `ruff` (e.g. Semgrep, Bandit, a dependency
vulnerability audit) has not been run in this environment. This is
disclosed rather than claimed as completed.

## No load/concurrency testing

The agent is designed for a single interactive user per process (the
CLI's REPL) or a small number of concurrent browser sessions (the web
frontend's in-memory session map). Load or high-concurrency behavior
has not been tested and is out of scope for this assignment.

## Web frontend is a demo/test surface, not a hardened deployment

`webapp.py`/`backend/src/booking_agent/web.py` has no authentication, no
per-user rate limiting, and holds sessions in an unbounded in-memory
dict with no expiry — a long-running process will accumulate sessions
until restarted. This is appropriate for local interactive use and
testing (the stated goal) but would need session expiry,
authentication, and a persistent/shared session store before any
multi-user or internet-facing deployment.

## React frontend has no automated UI tests

`frontend/` has a static lint pass (`oxlint`) and a production build
check (`npm run build`), both executed and passing, but no component or
end-to-end UI test suite (e.g. React Testing Library, Playwright) was
added. Behavior was instead verified by exercising the backend it
calls (`tests/test_web_api.py`) and by manual HTTP-level checks of the
built app being served correctly, including inside Docker (see
Test_Cases_and_Results.md). Clicking through the live UI with a real
API key has not been done in this environment.

## "Mobile" support is an installable PWA, not an app-store native app

The assignment's "executable ... by mobile" requirement is met by the
same React frontend, made installable on a phone's home screen as a
Progressive Web App (manifest + service worker, `frontend/vite.config.js`'s
`VitePWA` plugin): built with `npm run build`, confirmed to produce
`manifest.webmanifest`, `sw.js`, and icon assets, and confirmed served
with HTTP 200 both via `webapp.py` directly and inside the Docker
image. This is not a native (iOS/Android) app distributed through an
app store — it is a standards-based installable web app, which the
assignment's "prefer the simplest architecture" principle favors over
building and maintaining a second, platform-specific codebase. What has
not been done: installing it on an actual physical phone or an
emulator and confirming the install prompt/home-screen icon/offline
shell behavior visually (only HTTP-level verification of the generated
assets was performed in this environment).

## The Calendly integration has never been run against a real Calendly account

`integrations/calendly.py` makes genuine HTTP calls to Calendly's live
API, and `domains/clinic.py` registers its `get_calendly_booking_links`
tool only when `CALENDLY_API_KEY` is set — but no Calendly account or
personal access token was available in this environment, so this has
only been exercised by reading the code, never by actually calling
`https://api.calendly.com` and getting a real response back. Unlike the
multi-provider LLM claim (which *was* verified against two live
providers, see Test_Cases_and_Results.md), this integration's real-API
behavior is unverified. If you have a Calendly account, set
`CALENDLY_API_KEY` and try it — if the real API's response shape
differs from what this module assumes, that is the first place to
look.

## The 4th domain (food) demonstrates the architecture, not a 4th fully-realized assignment

`domains/food.py` was added specifically to prove domain independence
(see Architecture_Design.md) — it has the same depth of testing as the
other three domains (real OpenStreetMap restaurant search, disclosed
menu-item placeholder, procedural delivery-slot simulation), but it
was not part of the original assignment's three required use cases and
has had less real-world scrutiny of its business logic (e.g.
order-dedupe edge cases) than clinic/hotel/florist, which were refined
earlier in this project's development.
