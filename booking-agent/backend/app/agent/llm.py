"""Claude-powered natural-language understanding, with offline fallback.

The API key is read from the environment only. It is never returned by an API
route, never written to the database and never logged. If anything at all goes
wrong - missing key, network error, rate limit, malformed output - the caller
falls back to the keyword parser and tells the user.
"""
from __future__ import annotations

import json
import logging
from typing import Any, Optional

from app.agent import groq_llm
from app.agent.offline_parser import ParseResult
from app.config import get_settings

logger = logging.getLogger(__name__)

try:  # The SDK is optional at runtime: offline mode must work without it.
    import anthropic
except Exception:  # pragma: no cover - exercised only when the dep is absent
    anthropic = None  # type: ignore[assignment]


class LLMUnavailable(RuntimeError):
    """Raised whenever Claude cannot be used; the caller must fall back."""


SYSTEM_PROMPT = """You are the intent parser for a MOCK booking assistant that handles exactly two \
domains: flower delivery and doctor appointments. Everything in this system is a TEST \
PROVIDER simulation - no real order, delivery, appointment or payment ever happens.

Your only job is to call the `record_intent` tool with a structured reading of the \
user's latest message. Always call `record_intent` exactly once. Never answer the user \
directly and never write prose.

Rules:
- The doctor flow is strictly administrative scheduling. Never produce medical advice, \
diagnosis, triage or treatment suggestions, and never infer a medical condition. If the \
user describes symptoms, set intent to book_doctor and only record the specialization \
they explicitly named (leave it null if they named none).
- Approval is a UI action, not a sentence. If the user merely says "yes", "confirm", \
"go ahead" or similar, use intent "confirm_attempt". Never treat text as an approval.
- Resolve relative dates ("tomorrow", "next Monday") against the supplied today's date \
and output ISO yyyy-mm-dd.
- Only fill a slot the user actually supplied. Leave everything else null.
"""

INTENT_TOOL: dict[str, Any] = {
    "name": "record_intent",
    "description": "Record the structured intent and slots of the user's latest message.",
    "strict": True,
    "input_schema": {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "intent": {
                "type": "string",
                "enum": [
                    "book_flower", "book_doctor", "track", "cancel", "change_address",
                    "reschedule", "confirm_attempt", "greeting", "help", "unknown",
                ],
            },
            "domain": {"type": ["string", "null"], "enum": ["flower", "doctor", None]},
            "flower_type": {"type": ["string", "null"]},
            "quantity": {"type": ["integer", "null"]},
            "recipient_name": {"type": ["string", "null"]},
            "delivery_address": {"type": ["string", "null"]},
            "delivery_date": {"type": ["string", "null"], "description": "ISO yyyy-mm-dd"},
            "specialization": {"type": ["string", "null"]},
            "city": {"type": ["string", "null"]},
            "appointment_date": {"type": ["string", "null"], "description": "ISO yyyy-mm-dd"},
            "slot_time": {"type": ["string", "null"], "description": "HH:MM 24h"},
            "patient_name": {"type": ["string", "null"]},
            "booking_reference": {"type": ["string", "null"]},
        },
        "required": [
            "intent", "domain", "flower_type", "quantity", "recipient_name",
            "delivery_address", "delivery_date", "specialization", "city",
            "appointment_date", "slot_time", "patient_name", "booking_reference",
        ],
    },
}

SLOT_FIELDS = {
    "flower": ["flower_type", "quantity", "recipient_name", "delivery_address", "delivery_date"],
    "doctor": ["specialization", "city", "appointment_date", "slot_time", "patient_name"],
}


def claude_available() -> bool:
    settings = get_settings()
    if settings.llm_provider == "groq" or settings.llm_provider == "offline":
        return False
    return bool(settings.anthropic_api_key) and anthropic is not None


def active_provider() -> Optional[str]:
    """Which LLM backend will serve the next turn, or None for offline mode.

    "auto" prefers Anthropic when a key is present, then Groq, then offline.
    """
    settings = get_settings()
    provider = (settings.llm_provider or "auto").lower()
    if provider == "offline":
        return None
    if provider == "anthropic":
        return "claude" if claude_available() else None
    if provider == "groq":
        return "groq" if groq_llm.groq_available() else None
    if claude_available():
        return "claude"
    if groq_llm.groq_available():
        return "groq"
    return None


def parse_with_llm(
    message: str,
    *,
    today_iso: str,
    history: Optional[list[dict[str, str]]] = None,
    pending_slot: Optional[str] = None,
    active_domain: Optional[str] = None,
) -> ParseResult:
    """Extract intent + slots with whichever backend is configured.

    Raises :class:`LLMUnavailable` on any failure so the agent can fall back to
    the offline keyword parser and tell the user.
    """
    provider = active_provider()
    if provider == "claude":
        return parse_with_claude(
            message, today_iso=today_iso, history=history,
            pending_slot=pending_slot, active_domain=active_domain,
        )
    if provider == "groq":
        try:
            return groq_llm.parse_with_groq(
                message,
                system_prompt=SYSTEM_PROMPT,
                intent_tool=INTENT_TOOL,
                to_parse_result=_to_parse_result,
                today_iso=today_iso,
                history=history,
                pending_slot=pending_slot,
                active_domain=active_domain,
            )
        except groq_llm.GroqUnavailable as exc:
            raise LLMUnavailable(str(exc)) from exc
    raise LLMUnavailable("No LLM backend is configured")


def _client():
    settings = get_settings()
    if anthropic is None:
        raise LLMUnavailable("anthropic SDK is not installed")
    if not settings.anthropic_api_key:
        raise LLMUnavailable("ANTHROPIC_API_KEY is not configured")
    return anthropic.Anthropic(api_key=settings.anthropic_api_key)


def _call_claude(client: Any, messages: list[dict[str, Any]], system: str) -> Any:
    """Issue the request, degrading gracefully on older SDK builds."""
    settings = get_settings()
    kwargs: dict[str, Any] = {
        "model": settings.llm_model,
        "max_tokens": settings.llm_max_tokens,
        "system": system,
        "messages": messages,
        "tools": [INTENT_TOOL],
    }
    scoped = client.with_options(timeout=settings.llm_timeout_seconds)
    try:
        # Classification is a cheap task: keep effort low. tool_choice is left on
        # "auto" because forced tool choice is rejected by current models.
        return scoped.messages.create(output_config={"effort": "low"}, **kwargs)
    except TypeError:
        return scoped.messages.create(**kwargs)
    except Exception as exc:  # noqa: BLE001 - re-raised below after a shape retry
        if anthropic is not None and isinstance(exc, getattr(anthropic, "BadRequestError", ())):
            tool = {k: v for k, v in INTENT_TOOL.items() if k != "strict"}
            return scoped.messages.create(**{**kwargs, "tools": [tool]})
        raise


def parse_with_claude(
    message: str,
    *,
    today_iso: str,
    history: Optional[list[dict[str, str]]] = None,
    pending_slot: Optional[str] = None,
    active_domain: Optional[str] = None,
) -> ParseResult:
    """Extract intent + slots with Claude. Raises LLMUnavailable on any failure."""
    if anthropic is None:
        raise LLMUnavailable("anthropic SDK is not installed")

    context_lines = [f"Today's date is {today_iso}."]
    if active_domain:
        context_lines.append(f"The user is currently in the {active_domain} booking flow.")
    if pending_slot:
        context_lines.append(
            f"The assistant just asked for '{pending_slot}'. A bare answer fills that slot."
        )
    system = SYSTEM_PROMPT + "\n\n" + " ".join(context_lines)

    messages: list[dict[str, Any]] = []
    for turn in (history or [])[-6:]:
        if turn.get("role") in ("user", "assistant") and turn.get("content"):
            messages.append({"role": turn["role"], "content": turn["content"]})
    messages.append({"role": "user", "content": message})
    if messages[0]["role"] != "user":
        messages.insert(0, {"role": "user", "content": "(conversation start)"})

    try:
        client = _client()
        response = _call_claude(client, messages, system)
    except LLMUnavailable:
        raise
    except anthropic.AuthenticationError as exc:
        raise LLMUnavailable("Anthropic authentication failed") from exc
    except anthropic.RateLimitError as exc:
        raise LLMUnavailable("Anthropic rate limit reached") from exc
    except anthropic.APITimeoutError as exc:
        raise LLMUnavailable("Anthropic request timed out") from exc
    except anthropic.APIConnectionError as exc:
        raise LLMUnavailable("Could not reach the Anthropic API") from exc
    except anthropic.APIStatusError as exc:
        raise LLMUnavailable(f"Anthropic API error (status {exc.status_code})") from exc
    except Exception as exc:  # noqa: BLE001 - never let the chat route die
        logger.warning("Unexpected Claude failure: %s", type(exc).__name__)
        raise LLMUnavailable("Unexpected Claude failure") from exc

    if getattr(response, "stop_reason", None) == "refusal":
        raise LLMUnavailable("Claude declined to classify this message")

    payload: dict[str, Any] | None = None
    for block in getattr(response, "content", []) or []:
        if getattr(block, "type", None) == "tool_use" and getattr(block, "name", "") == "record_intent":
            raw = block.input
            payload = raw if isinstance(raw, dict) else json.loads(raw)
            break
    if not payload:
        raise LLMUnavailable("Claude returned no structured intent")

    return _to_parse_result(payload)


def _to_parse_result(payload: dict[str, Any]) -> ParseResult:
    intent = str(payload.get("intent") or "unknown")
    domain = payload.get("domain")
    if domain not in ("flower", "doctor"):
        domain = {"book_flower": "flower", "book_doctor": "doctor",
                  "change_address": "flower", "reschedule": "doctor"}.get(intent)

    slots: dict[str, Any] = {}
    for field in SLOT_FIELDS.get(domain or "", []):
        value = payload.get(field)
        if value in (None, "", []):
            continue
        if field == "quantity":
            try:
                value = int(value)
            except (TypeError, ValueError):
                continue
            if not 1 <= value <= 500:
                continue
        slots[field] = value

    ref = payload.get("booking_reference")
    return ParseResult(
        intent=intent,
        domain=domain,
        slots=slots,
        target_reference=str(ref).upper() if ref else None,
        confidence=0.9,
        source="claude",
    )
