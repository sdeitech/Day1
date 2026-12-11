"""OpenAI provider (Responses API). Needs OPENAI_API_KEY. Model: OPENAI_MODEL, default gpt-6.2-astra."""
from __future__ import annotations

import json
import logging
import os
from typing import Any

from . import RunTool

log = logging.getLogger(__name__)
MAX_TOOL_ROUNDS = 12


class OpenAIProvider:
    name = "openai"

    def __init__(self, client: Any = None, model: str | None = None):
        if client is None:
            from openai import OpenAI
            client = OpenAI()
        self.client = client
        self.model = model or os.environ.get("OPENAI_MODEL", "gpt-6.2-astra")

    def turn(self, history, system, tools, user_text, context, run_tool: RunTool):
        specs = [{"type": "function", "name": t["name"], "description": t["description"],
                  "parameters": t["input_schema"], "strict": True} for t in tools]
        history.append({"role": "user", "content": user_text})
        history.append({"role": "developer", "content": context})
        for _ in range(MAX_TOOL_ROUNDS):
            response = self.client.responses.create(
                model=self.model, instructions=system, input=history, tools=specs,
                store=False, include=["reasoning.encrypted_content"],
            )
            # Keep every output item (reasoning included) so the next request has full context.
            history.extend(item.model_dump(mode="json", exclude_none=True) for item in response.output)
            calls = [i for i in response.output if i.type == "function_call"]
            if not calls:
                return (response.output_text or "").strip() or None
            for call in calls:
                try:
                    args = json.loads(call.arguments or "{}")
                except json.JSONDecodeError:
                    result, is_error = "Error: arguments were not valid JSON", True
                else:
                    result, is_error = run_tool(call.name, args)
                history.append({"type": "function_call_output", "call_id": call.call_id, "output": result})
        log.error("openai tool loop limit hit")
        return None
