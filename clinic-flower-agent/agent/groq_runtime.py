"""Third runtime: the same agent on Groq (free API key at console.groq.com).

Groq serves open models (Llama, GPT-OSS, Qwen...) through an OpenAI-style chat API with function
calling. Everything deterministic is reused unchanged: the 20 ToolSpecs, the ToolExecutor
(validation, approval gate, retries) and the services. This file is only the agent loop.
"""

from __future__ import annotations

import copy
import json
import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from .config import Settings
from .orchestrator import AgentEvents, ToolCallRecord, TurnResult
from .prompts import SYSTEM_PROMPT, memory_block
from .services import Services
from .tools import TOOLS, ToolExecutor, ToolOutcome
from .tools.executor import Approver

log = logging.getLogger(__name__)

DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
# Used when the main model's free daily quota runs out (each Groq model has its own quota).
DEFAULT_GROQ_FALLBACK_MODEL = "openai/gpt-oss-20b"
MAX_TRANSIENT_RETRIES = 2  # connection errors, timeouts, 5xx
MAX_BAD_TOOL_CALL_RETRIES = 2  # Groq returns 400 "tool_use_failed" when the model writes a malformed call
MAX_COMPLETION_TOKENS = 1024  # reserved against the 8K tokens-per-minute free tier, so keep it small
OLD_TOOL_RESULT_CHARS = 600
RATE_LIMIT_MAX_WAITS = 5
RATE_LIMIT_MAX_SLEEP = 65.0


def _nullable_optionals(schema: Any) -> Any:
    """Groq validates tool arguments server-side, and open models often send null for optional
    fields they don't use. Let optional fields accept null; nulls are stripped before execution."""
    if not isinstance(schema, dict):
        return schema
    out = copy.deepcopy(schema)
    props = out.get("properties")
    if isinstance(props, dict):
        required = set(out.get("required", []))
        for name, prop in props.items():
            prop = _nullable_optionals(prop)
            if name not in required and isinstance(prop.get("type"), str):
                prop["type"] = [prop["type"], "null"]
                if "enum" in prop:
                    prop["enum"] = [*prop["enum"], None]
            props[name] = prop
    if isinstance(out.get("items"), dict):
        out["items"] = _nullable_optionals(out["items"])
    return out


def parse_wait(message: str) -> float:
    """Seconds from Groq's "Please try again in 1h2m3.5s" / "17m29.3s" / "450ms" text; 30 if absent."""
    match = re.search(r"try again in ((?:[\d.]+(?:h|ms|m|s))+)", message)
    if not match:
        return 30.0
    scale = {"h": 3600, "m": 60, "s": 1, "ms": 0.001}
    return sum(float(n) * scale[u] for n, u in re.findall(r"([\d.]+)(ms|h|m|s)", match.group(1)))


def strip_nulls(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: strip_nulls(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [strip_nulls(v) for v in value if v is not None]
    return value


def groq_tools() -> list[dict[str, Any]]:
    return [{"type": "function",
             "function": {"name": t.name, "description": t.description,
                          "parameters": _nullable_optionals(t.input_schema)}}
            for t in TOOLS]


class GroqClinicFlowerAgent:
    """Same public shape as ClinicFlowerAgent: `chat(text)` -> TurnResult."""

    def __init__(self, settings: Settings, services: Services, approver: Approver,
                 client: Any | None = None, events: AgentEvents | None = None, model: str | None = None,
                 sleep=time.sleep):
        self.settings = settings
        self.services = services
        self.events = events or AgentEvents()
        self.model = model or os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL)
        fallback = os.getenv("GROQ_FALLBACK_MODEL", DEFAULT_GROQ_FALLBACK_MODEL).strip()
        self.fallback_model = fallback if fallback and fallback != self.model else None
        self.client = client or self._default_client()
        self.executor = ToolExecutor(services, settings.user_id, approver,
                                     max_retries=settings.tool_max_retries,
                                     retry_base_delay=settings.tool_retry_base_delay)
        self.tools = groq_tools()
        system = SYSTEM_PROMPT + "\n\n" + memory_block(services.common.get_user_preferences(settings.user_id))
        self._base_system = system
        self.messages: list[dict[str, Any]] = [{"role": "system", "content": system}]
        self.total_usage: dict[str, int] = {}
        self._sleep = sleep
        self._turn_start = 1

    @staticmethod
    def _default_client() -> Any:
        from groq import Groq  # reads GROQ_API_KEY; retries 429/5xx itself

        # No SDK retries: it would sleep through long retry-after values (up to the daily-quota reset)
        # without telling anyone. _create_with_repair handles rate limits, outages and timeouts itself.
        return Groq(max_retries=0, timeout=60.0)

    # ------------------------------------------------------------------ model call
    def _compacted_messages(self) -> list[dict[str, Any]]:
        """Keep requests small for Groq's free tier (8K tokens/minute): tool results from earlier
        turns are shortened; the current turn's results are sent in full."""
        out = []
        for i, m in enumerate(self.messages):
            content = m.get("content")
            if (m.get("role") == "tool" and i < self._turn_start and isinstance(content, str)
                    and len(content) > OLD_TOOL_RESULT_CHARS):
                m = {**m, "content": content[:OLD_TOOL_RESULT_CHARS]
                     + " ...(shortened; call the tool again if you need the full data)"}
            out.append(m)
        return out

    def _create(self) -> Any:
        return self.client.chat.completions.create(
            model=self.model,
            messages=self._compacted_messages(),
            tools=self.tools,
            tool_choice="auto",
            parallel_tool_calls=True,
            temperature=0.2,
            # gpt-oss models think before answering; "low" keeps that short (fewer tokens, faster replies)
            **({"reasoning_effort": "low"} if "gpt-oss" in self.model else {}),
            max_completion_tokens=MAX_COMPLETION_TOKENS,  # Groq reserves this against the TPM limit
        )

    @staticmethod
    def _rate_limit_wait(exc: Exception) -> float | None:
        """Seconds Groq asks us to wait, if this is a 429; None otherwise."""
        if getattr(exc, "status_code", None) != 429:
            return None
        response = getattr(exc, "response", None)
        header = response.headers.get("retry-after") if response is not None else None
        try:
            return float(header)
        except (TypeError, ValueError):
            return parse_wait(str(exc))

    def _create_with_repair(self) -> Any:
        """Retries for (a) malformed tool calls (400 tool_use_failed) and (b) free-tier rate limits,
        waiting as long as Groq asks."""
        bad_calls = waits = transient = 0
        while True:
            try:
                return self._create()
            except Exception as exc:
                wait = self._rate_limit_wait(exc)
                if wait is not None and wait > RATE_LIMIT_MAX_SLEEP:
                    # A long wait means a daily quota is used up: waiting won't help this turn.
                    if self.fallback_model:
                        log.warning("Groq quota for %s used up; switching to %s", self.model, self.fallback_model)
                        self.model, self.fallback_model = self.fallback_model, None
                        continue
                    raise
                if wait is not None and waits < RATE_LIMIT_MAX_WAITS:
                    waits += 1
                    wait = min(wait + 1, RATE_LIMIT_MAX_SLEEP)
                    log.warning("Groq rate limit; waiting %.0fs (%d/%d)", wait, waits, RATE_LIMIT_MAX_WAITS)
                    self.events.on_text(f"(Groq free-tier rate limit reached; waiting {wait:.0f}s, then continuing.)")
                    self._sleep(wait)
                    continue
                status = getattr(exc, "status_code", None)
                is_transient = (isinstance(status, int) and status >= 500) or any(
                    k in type(exc).__name__ for k in ("Connection", "Timeout"))
                if is_transient and transient < MAX_TRANSIENT_RETRIES:
                    transient += 1
                    log.warning("Groq temporary error (%s); retrying (%d)", type(exc).__name__, transient)
                    self._sleep(2.0 * transient)
                    continue
                if "tool_use_failed" in str(exc) and bad_calls < MAX_BAD_TOOL_CALL_RETRIES:
                    bad_calls += 1
                    log.warning("Model produced a malformed tool call; retrying (%d)", bad_calls)
                    continue
                raise

    def _track_usage(self, response: Any, turn_usage: dict[str, int]) -> None:
        usage = getattr(response, "usage", None)
        for key in ("prompt_tokens", "completion_tokens"):
            value = getattr(usage, key, 0) or 0
            turn_usage[key] = turn_usage.get(key, 0) + value
            self.total_usage[key] = self.total_usage.get(key, 0) + value

    # ------------------------------------------------------------------ tools
    def _execute(self, name: str, raw_args: str | None) -> tuple[dict[str, Any], ToolOutcome]:
        try:
            args = strip_nulls(json.loads(raw_args or "{}"))
        except json.JSONDecodeError as exc:
            msg = json.dumps({"error": {"code": "invalid_json", "message": f"Arguments are not valid JSON: {exc}"}})
            return {}, ToolOutcome(msg, is_error=True)
        return args, self.executor.run(name, args)

    def _run_tools(self, tool_calls: list[Any], records: list[ToolCallRecord]) -> list[dict[str, Any]]:
        calls = [(c.id, c.function.name, c.function.arguments) for c in tool_calls]
        for _, name, raw in calls:
            try:
                self.events.on_tool_call(name, json.loads(raw or "{}"))
            except json.JSONDecodeError:
                self.events.on_tool_call(name, {"_raw": raw})

        results: dict[str, tuple[dict, ToolOutcome]] = {}
        auto = [c for c in calls if not self.executor.needs_approval(c[1])]
        gated = [c for c in calls if self.executor.needs_approval(c[1])]
        if auto:  # independent low-risk calls run concurrently
            with ThreadPoolExecutor(max_workers=max(1, self.settings.tool_parallelism)) as pool:
                futures = {cid: pool.submit(self._execute, name, raw) for cid, name, raw in auto}
                results.update({cid: f.result() for cid, f in futures.items()})
        for cid, name, raw in gated:  # sensitive calls one at a time, each behind approval
            results[cid] = self._execute(name, raw)

        messages = []
        for cid, name, _ in calls:
            args, outcome = results[cid]
            self.events.on_tool_result(name, outcome)
            records.append(ToolCallRecord(name, args, outcome.is_error, outcome.attempts, outcome.approved,
                                          outcome.content))
            messages.append({"role": "tool", "tool_call_id": cid, "content": outcome.content})
        return messages

    # ------------------------------------------------------------------ main loop
    def _refresh_context(self) -> None:
        """Put today's date/time and the user's location in the system prompt at the start of each turn.
        On the free tier every model call costs ~20s of rate-limit budget; this saves 2-3 calls per turn."""
        try:
            now = self.services.common.get_current_datetime()
            loc = self.services.common.get_user_location(self.settings.user_id)
        except Exception:  # the tools are still there if this fails
            return
        where = loc.get("address") or loc.get("city") or "unknown area"
        context = (f"\n\n## Current context (already known, no need to call tools for it)\n"
                   f"- Now: {now['weekday']} {now['date']} {now['time']} ({now['timezone']})\n"
                   f"- User location: {where} (lat {loc.get('lat')}, lng {loc.get('lng')}). Use it for \"near me\" "
                   f"unless the user names another place.")
        self.messages[0]["content"] = self._base_system + context

    def chat(self, user_text: str) -> TurnResult:
        self._refresh_context()
        turn_start = self._turn_start = len(self.messages)
        self.messages.append({"role": "user", "content": user_text})
        records: list[ToolCallRecord] = []
        turn_usage: dict[str, int] = {}

        for iteration in range(1, self.settings.max_iterations + 1):
            try:
                response = self._create_with_repair()
            except Exception:
                del self.messages[turn_start:]  # keep history valid; actions already taken stay in services
                raise
            self._track_usage(response, turn_usage)
            choice = response.choices[0]
            msg = choice.message
            tool_calls = list(msg.tool_calls or [])

            assistant: dict[str, Any] = {"role": "assistant", "content": msg.content or ""}
            if tool_calls:
                assistant["tool_calls"] = [{"id": c.id, "type": "function",
                                            "function": {"name": c.function.name,
                                                         "arguments": c.function.arguments}}
                                           for c in tool_calls]
            self.messages.append(assistant)
            if msg.content and tool_calls:
                self.events.on_text(msg.content)

            if tool_calls:
                self.messages.extend(self._run_tools(tool_calls, records))
                continue
            text = msg.content or ""
            if choice.finish_reason == "length":
                text += "\n(My reply was cut short. Ask me to continue.)"
            return TurnResult(text, choice.finish_reason or "stop", iteration, records, turn_usage)

        note = (f"I stopped after {self.settings.max_iterations} steps without finishing. "
                "Tell me how you'd like to continue.")
        return TurnResult(note, "max_iterations", self.settings.max_iterations, records, turn_usage)

    def reset(self) -> None:
        del self.messages[1:]
