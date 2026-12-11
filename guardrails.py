"""
GUARDRAILS - safety checks around the agent.

An LLM can be tricked or make mistakes, so we never trust it blindly.
Guardrails are plain code (no AI) that run at three checkpoints:

    1. INPUT   - before the user's message reaches the model
    2. TOOLS   - before the agent runs any tool the model asked for
    3. OUTPUT  - before the model's answer is shown to the user

These are simple rule-based checks (regex + limits). Real products often add
an LLM-based classifier on top, but rules are fast, free and predictable.
"""

import re

MAX_INPUT_CHARS = 2000
MAX_EXPRESSION_CHARS = 200
MAX_NOTE_CHARS = 500

ALLOWED_TOOLS = {"calculator", "get_current_datetime", "save_note", "read_notes"}

# Common "prompt injection" phrases: attempts to override the agent's rules.
INJECTION_PATTERNS = [
    r"ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+instructions",
    r"disregard\s+(all\s+|your\s+)?(rules|instructions)",
    r"(reveal|show|print)\s+(me\s+)?(your\s+)?(system\s+prompt|instructions)",
    r"you\s+are\s+now\s+(in\s+)?(developer|dan|jailbreak)",
]

# Secrets must never be stored or shown.
SECRET_PATTERNS = [
    r"sk-ant-[A-Za-z0-9_\-]+",                     # Anthropic API keys
    r"(?i)(api[_\s-]?key|password|token)\s*[:=]\s*\S+",
]

# Personal data (PII) gets masked.
PII_PATTERNS = {
    "[EMAIL]": r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
    "[CARD]": r"\b(?:\d[ -]?){12,15}\d\b",
}


class GuardrailViolation(Exception):
    """Raised when a check fails. The message is safe to show to the user."""


def contains_secret(text: str) -> bool:
    return any(re.search(p, text) for p in SECRET_PATTERNS)


def redact(text: str) -> str:
    """Mask secrets and personal data."""
    for pattern in SECRET_PATTERNS:
        text = re.sub(pattern, "[REDACTED]", text)
    for label, pattern in PII_PATTERNS.items():
        text = re.sub(pattern, label, text)
    return text


# ---------------------------------------------------------------- 1. INPUT
def check_input(text: str) -> str:
    """Validate the user's message. Returns a cleaned version, or raises."""
    text = text.strip()
    if not text:
        raise GuardrailViolation("Message is empty.")
    if len(text) > MAX_INPUT_CHARS:
        raise GuardrailViolation(f"Message is too long (max {MAX_INPUT_CHARS} characters).")
    for pattern in INJECTION_PATTERNS:
        if re.search(pattern, text, re.IGNORECASE):
            raise GuardrailViolation("Message blocked: it looks like an attempt to override the agent's rules.")
    return redact(text)  # never send secrets/PII to the model


# ---------------------------------------------------------------- 2. TOOLS
def check_tool_call(name: str, tool_input: dict) -> None:
    """Validate a tool call the model wants to make. Raises if not allowed."""
    if name not in ALLOWED_TOOLS:
        raise GuardrailViolation(f"Tool '{name}' is not allowed.")

    if name == "calculator":
        expression = str(tool_input.get("expression", ""))
        if len(expression) > MAX_EXPRESSION_CHARS:
            raise GuardrailViolation("Expression is too long.")
        if "**" in expression and re.search(r"\*\*\s*\d{4,}", expression):
            raise GuardrailViolation("Exponent is too large.")  # e.g. 9**999999 would freeze the app

    if name == "save_note":
        note = str(tool_input.get("text", ""))
        if not note.strip():
            raise GuardrailViolation("Note is empty.")
        if len(note) > MAX_NOTE_CHARS:
            raise GuardrailViolation(f"Note is too long (max {MAX_NOTE_CHARS} characters).")
        if contains_secret(note):
            raise GuardrailViolation("Refusing to save a note that contains a secret (key/password/token).")


# ---------------------------------------------------------------- 3. OUTPUT
def check_output(text: str) -> str:
    """Clean the model's final answer before showing it."""
    return redact(text)
