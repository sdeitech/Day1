# Framework Selection

## Selected approach

The **OpenAI Agents SDK** (`openai-agents`), using its **LiteLLM model
extension** (`agents.extensions.models.litellm_model.LitellmModel`),
rather than a single-provider SDK or a heavier multi-agent framework
(LangGraph, CrewAI, etc.). One agent core is reused across all three
assignment use cases (clinic, hotel, florist) by making the tool set,
system prompt, and state schema pluggable per `Domain`, rather than
building three separate agents or adopting a multi-agent framework to
coordinate them.

This supersedes an earlier iteration of this project that called the
Anthropic Messages API directly: that version only worked with Claude.
The assignment's requirement that "the user should be able to use any
model, any API from different LLM providers" needed a provider
abstraction, not a single-vendor SDK.

## Why the OpenAI Agents SDK (not the Claude Agent SDK or a raw
   provider SDK)

- **Provider-agnostic by construction.** The Agents SDK's own `Model`
  interface is provider-neutral; its LiteLLM extension routes through
  [LiteLLM](https://docs.litellm.ai/), which normalizes 100+ providers
  (Anthropic, OpenAI, Google Gemini, Azure OpenAI, Cohere, Groq,
  Mistral, and more) behind one call shape. Switching providers is a
  one-line config change (`LLM_MODEL=anthropic/claude-sonnet-5-5` →
  `LLM_MODEL=openai/gpt-5` → `LLM_MODEL=gemini/gemini-2.5-flash`, …),
  with **zero changes to `agent.py` or any domain module** — verified
  directly in this environment: the same code was run unmodified
  against both `anthropic/claude-sonnet-5-5` and `openai/gpt-5` and
  reached each provider's real API (see
  Test_Cases_and_Results.md).
- **Native tool calling, no reimplementation.** `agents.function_tool`
  derives a tool's JSON schema directly from a Python function's type
  hints and docstring, and the SDK's `Runner` already implements the
  full reasoning → tool-selection → execution → validation → response
  loop, including a built-in `max_turns` bound — no hand-rolled
  tool-use loop (as the earlier Anthropic-only version had) to
  maintain per provider.
- **The Claude Agent SDK and the OpenAI Agents SDK's own native
  (non-LiteLLM) mode were both rejected for this role** because each
  is still tied to one vendor's API shape; routing through LiteLLM
  inside the Agents SDK gets the SDK's agent/tool ergonomics (sessions,
  bounded turns, structured tool definitions) without that lock-in.
- **The business-critical guardrail is still a plain Python check**,
  not a framework-specific abstraction: each tool's wrapper function
  (`core.agent.Agent._wrap_tool`) blocks the domain's booking tool unless
  `TaskState.approval_status == "approved"`, so it holds
  identically regardless of which LiteLLM provider is driving the
  conversation — proven in `tests/test_guardrails.py` by driving the
  real `Runner` loop against a scripted fake `Model` that attempts to
  call the booking tool directly, and against a real provider.
- This still avoids LangGraph/CrewAI-style multi-agent orchestration,
  consistent with the assignment's own "a single stateful agent with
  modular tools... a multi-agent architecture would add unnecessary
  complexity."

## Trade-off accepted

Routing through LiteLLM adds dependency weight (`openai-agents[litellm]`
pulls in `litellm`, `openai`, and their own dependencies — see
`backend/requirements.txt`) compared to calling one provider's SDK
directly. This was accepted deliberately: the assignment's explicit
multi-provider requirement outweighs the "fewer dependencies" default
preference here, and the dependency is a single, actively maintained
package rather than several hand-written provider adapters.

## When a heavier framework would be justified

If this use case grew to coordinate multiple independent agents (for
example, a separate billing agent and a separate scheduling agent
handing off to each other), LangGraph or CrewAI — or the Agents SDK's
own built-in handoffs feature — would become appropriate. That is out
of scope here.

## Frontend/backend framework selection (web and mobile access)

- **Backend: FastAPI.** Chosen because it is a thin, typed HTTP layer
  over Python functions with first-class Pydantic request/response
  models, automatic validation (missing/invalid fields are rejected
  before reaching `core.agent.Agent`), and no new language or runtime to
  introduce — the backend is `backend/src/booking_agent/web.py`, a direct
  wrapper over the existing `core.agent.Agent`/`Domain` core, not a
  reimplementation. Flask was also viable for this scope; FastAPI was
  preferred for the built-in request validation and async-ready server
  (`uvicorn`), which removes hand-written input-validation boilerplate
  at the API boundary.
- **Frontend: React + Vite.** Requested explicitly for this iteration.
  Vite gives a fast dev server with API proxying (no CORS workaround
  needed in development) and a small, dependency-light production
  build (`npm run build` → `web/dist/`, ~70 kB gzipped total). React
  keeps the three UI concerns (domain picker, chat log, state panel)
  as small, independently testable components rather than one
  monolithic script, and its component model scales cleanly if the UI
  grows (e.g. a booking-history view) without restructuring the whole
  page.
- **Mobile: the same React app, made installable (PWA), not React
  Native/Flutter.** `vite-plugin-pwa` (`frontend/vite.config.js`) adds
  a web app manifest and a service worker to the existing build, so
  the frontend is both a responsive website and an installable,
  home-screen app with its own icon and standalone window on a phone —
  with zero additional UI code, API layer, or app-store distribution
  pipeline. This is consistent with "prefer the simplest architecture
  that satisfies functional and non-functional requirements": a native
  (React Native/Flutter) app would require a second UI implementation,
  a different toolchain, and app-store packaging to satisfy a
  requirement the existing web app already meets.
