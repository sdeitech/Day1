"""Google Gemini provider (works on the free tier of the Gemini API).

Needs GEMINI_API_KEY (free from https://aistudio.google.com/apikey).
Model: GEMINI_MODEL env var, default gemini-3.8-flash. Free-tier models are
sometimes overloaded (503) or rate limited (429); the provider then retries the
same request on GEMINI_FALLBACK_MODELS (comma separated).
"""
from __future__ import annotations

import json
import logging
import os
from typing import Any

from google import genai
from google.genai import errors, types

from . import RunTool

log = logging.getLogger(__name__)
MAX_TOOL_ROUNDS = 12


def _declaration(tool: dict) -> types.FunctionDeclaration:
    schema = tool["input_schema"]
    kw: dict[str, Any] = {"name": tool["name"], "description": tool["description"]}
    if schema.get("properties"):
        kw["parameters_json_schema"] = schema
    return types.FunctionDeclaration(**kw)


class GeminiProvider:
    name = "gemini"

    def __init__(self, client: Any = None, model: str | None = None):
        # Short timeout and few retries: a chat customer shouldn't wait minutes.
        # If a model is busy we move on to the next model instead.
        self.client = client or genai.Client(
            api_key=os.environ.get("GEMINI_API_KEY"),
            http_options=types.HttpOptions(timeout=45_000, retry_options=types.HttpRetryOptions(attempts=2)),
        )
        self.model = model or os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")
        fallbacks = os.environ.get("GEMINI_FALLBACK_MODELS", "gemini-3.6-flash,gemini-3.5-flash-lite")
        self.models = [self.model] + [m.strip() for m in fallbacks.split(",") if m.strip() and m.strip() != self.model]

    def _generate(self, contents, config):
        last: Exception | None = None
        for model in self.models:
            try:
                return self.client.models.generate_content(model=model, contents=contents, config=config)
            except errors.APIError as e:
                if e.code not in (429, 500, 503, 504):
                    raise
                log.warning("gemini model %s unavailable (%s), trying next", model, e.code)
                last = e
        raise last  # type: ignore[misc]

    def turn(self, history, system, tools, user_text, context, run_tool: RunTool):
        config = types.GenerateContentConfig(
            system_instruction=system,
            tools=[types.Tool(function_declarations=[_declaration(t) for t in tools])],
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        )
        contents = [types.Content.model_validate(c) for c in history]
        user = types.Content(role="user", parts=[
            types.Part.from_text(text=user_text),
            types.Part.from_text(text=f"[System context, not written by the customer: {context}]"),
        ])
        contents.append(user)
        history.append(user.model_dump(mode="json", exclude_none=True))

        for _ in range(MAX_TOOL_ROUNDS):
            response = self._generate(contents, config)
            candidate = response.candidates[0] if response.candidates else None
            if candidate is None or candidate.content is None:
                log.warning("gemini returned no content: %s", getattr(response, "prompt_feedback", None))
                return None
            contents.append(candidate.content)
            history.append(candidate.content.model_dump(mode="json", exclude_none=True))

            calls = [p.function_call for p in (candidate.content.parts or []) if p.function_call]
            if not calls:
                text = "".join(p.text for p in candidate.content.parts or []
                               if p.text and not getattr(p, "thought", False)).strip()
                return text or None

            parts = []
            for call in calls:
                result, is_error = run_tool(call.name, dict(call.args or {}))
                payload = {"error": result} if is_error else {"result": json.loads(result)}
                parts.append(types.Part.from_function_response(name=call.name, response=payload))
            tool_msg = types.Content(role="user", parts=parts)
            contents.append(tool_msg)
            history.append(tool_msg.model_dump(mode="json", exclude_none=True))
        log.error("gemini tool loop limit hit")
        return None
