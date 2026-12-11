"""Anthropic Claude provider. Needs ANTHROPIC_API_KEY. Model: CLAUDE_MODEL, default claude-opus-5-5."""
from __future__ import annotations

import logging
import os
from typing import Any

import anthropic

from . import RunTool

log = logging.getLogger(__name__)
MAX_TOOL_ROUNDS = 12


class ClaudeProvider:
    name = "claude"

    def __init__(self, client: Any = None, model: str | None = None, effort: str = "medium"):
        self.client = client or anthropic.Anthropic()
        self.model = model or os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")
        self.effort = effort

    def turn(self, history, system, tools, user_text, context, run_tool: RunTool):
        specs = [{**t, "strict": True} for t in tools]
        history.append({"role": "user", "content": user_text})
        # Mid-conversation system message keeps the cached prefix unchanged.
        history.append({"role": "system", "content": context})
        for _ in range(MAX_TOOL_ROUNDS):
            response = self.client.beta.messages.create(
                model=self.model, max_tokens=16000,
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                tools=specs, messages=history,
                output_config={"effort": self.effort},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
            )
            if response.stop_reason == "refusal":
                log.warning("refusal: %s", response.stop_details)
                return None
            history.append({"role": "assistant",
                            "content": [b.model_dump(mode="json", exclude_none=True) for b in response.content]})
            if response.stop_reason == "pause_turn":
                continue
            uses = [b for b in response.content if b.type == "tool_use"]
            if response.stop_reason == "tool_use" and uses:
                results = []
                for b in uses:
                    content, is_error = run_tool(b.name, b.input)
                    r = {"type": "tool_result", "tool_use_id": b.id, "content": content}
                    if is_error:
                        r["is_error"] = True
                    results.append(r)
                history.append({"role": "user", "content": results})
                continue
            return "\n".join(b.text for b in response.content if b.type == "text").strip() or None
        log.error("claude tool loop limit hit")
        return None
