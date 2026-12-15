"""Deterministic input gate: rejects malformed input before any LLM call."""
from __future__ import annotations

import re

MIN_WORDS = 15
MIN_ALPHA_RATIO = 0.6
MAX_CHARS = 200_000


def check_input(text: str | None) -> list[str]:
    """Return a list of rejection reasons (empty list == input is acceptable)."""
    if text is None or not text.strip():
        return ["input is empty"]
    if len(text) > MAX_CHARS:
        return [f"input too long ({len(text)} chars > {MAX_CHARS})"]

    reasons = []
    words = re.findall(r"[A-Za-z]+", text)
    if len(words) < MIN_WORDS:
        reasons.append(f"input too short to be a consultation ({len(words)} words < {MIN_WORDS})")

    non_space = [c for c in text if not c.isspace()]
    alpha_ratio = sum(c.isalpha() for c in non_space) / max(len(non_space), 1)
    if alpha_ratio < MIN_ALPHA_RATIO:
        reasons.append(f"input looks garbled/binary (letter ratio {alpha_ratio:.2f} < {MIN_ALPHA_RATIO})")
    return reasons
