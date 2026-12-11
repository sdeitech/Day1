"""
MOCK LLM - a fake, offline stand-in for the Claude API.

Use it when you don't have an API key yet, and in automated tests.
It is NOT intelligent: it uses simple if/else rules to decide which tool to
call. But it returns responses in the same SHAPE as the real API
(content blocks + stop_reason), so the agent loop runs exactly as it would
for real. That's the point: you can learn and test the loop for free.
"""

import re
import uuid
from types import SimpleNamespace


def text_block(text):
    return SimpleNamespace(type="text", text=text)


def tool_block(name, tool_input):
    return SimpleNamespace(type="tool_use", id=f"toolu_{uuid.uuid4().hex[:8]}", name=name, input=tool_input)


def make_response(content, stop_reason):
    return SimpleNamespace(content=content, stop_reason=stop_reason,
                           usage=SimpleNamespace(input_tokens=0, output_tokens=0))


class _RuleBasedMessages:
    def create(self, *, messages, **kwargs):
        last = messages[-1]["content"]

        # The agent just sent back tool results -> give a "final answer".
        if isinstance(last, list):
            results = "; ".join(str(r["content"]).strip() for r in last)
            return make_response([text_block(f"(mock) Done. Result: {results}")], "end_turn")

        lower = last.lower()

        note = re.search(r"save (?:a )?note:?\s*(.+)", last, re.IGNORECASE)
        if note:
            return make_response([tool_block("save_note", {"text": note.group(1)})], "tool_use")
        if "note" in lower:
            return make_response([tool_block("read_notes", {})], "tool_use")
        if any(word in lower for word in ("date", "today", "time", "day")):
            return make_response([tool_block("get_current_datetime", {})], "tool_use")

        math = re.search(r"[\d(][\d\s.+\-*/%()]*[\d)]", last)
        if math and any(op in math.group() for op in "+-*/%"):
            return make_response([tool_block("calculator", {"expression": math.group().strip()})], "tool_use")

        return make_response(
            [text_block("(mock) Offline mode: I only understand math, date/time, and notes.")], "end_turn")


class MockClient:
    """Drop-in replacement for anthropic.Anthropic() in this project."""

    def __init__(self):
        self.messages = _RuleBasedMessages()
        self.beta = SimpleNamespace(messages=self.messages)
