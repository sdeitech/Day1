"""LLM agent: Google Gemini function calling over every tool in the registry."""
from __future__ import annotations

import json
from datetime import date
from typing import Any, Callable

from app.agent.prompt import build_system_instruction
from app.services.dispatcher import ToolDispatcher
from app.services.registry import BusinessRegistry

MAX_STEPS = 6
_TYPE_MAP = {"string": "STRING", "integer": "INTEGER", "number": "NUMBER", "boolean": "BOOLEAN"}


class GeminiAgent:
    def __init__(self, api_key: str, model: str, registry: BusinessRegistry, dispatcher: ToolDispatcher,
                 client: Any = None, today: Callable[[], date] = date.today):
        self.api_key = api_key
        self.model = model
        self.registry = registry
        self.dispatcher = dispatcher
        self.today = today
        self._client = client

    @property
    def client(self):
        if self._client is None:
            from google import genai  # imported lazily so the app runs without the SDK in mock mode

            self._client = genai.Client(api_key=self.api_key)
        return self._client

    # ------------------------------------------------------------ prompt/tools
    def system_instruction(self) -> str:
        return build_system_instruction(self.registry, self.today())

    def function_declarations(self) -> list:
        from google.genai import types

        declarations = []
        for b in self.registry.list():
            for t in b["tools"]:
                params = None
                if t["parameters"]:
                    params = types.Schema(
                        type="OBJECT",
                        properties={name: types.Schema(type=_TYPE_MAP[spec["type"]], description=spec["description"])
                                    for name, spec in t["parameters"].items()},
                        required=t["required"] or None,
                    )
                declarations.append(types.FunctionDeclaration(
                    name=t["name"], description=f"[{b['name']}] {t['description']}", parameters=params))
        return declarations

    # -------------------------------------------------------------------- loop
    def respond(self, history: list[dict], message: str) -> dict:
        from google.genai import types

        contents = [types.Content(role="user" if m["role"] == "user" else "model",
                                  parts=[types.Part.from_text(text=m["content"])]) for m in history]
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text=message)]))
        config = types.GenerateContentConfig(
            system_instruction=self.system_instruction(),
            tools=[types.Tool(function_declarations=self.function_declarations())],
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            temperature=0.2,
        )
        tool_calls: list[dict] = []
        reply = None
        try:
            for _ in range(MAX_STEPS):
                response = self.client.models.generate_content(model=self.model, contents=contents, config=config)
                calls = response.function_calls or []
                if not calls:
                    reply = (response.text or "").strip()
                    break
                contents.append(response.candidates[0].content)
                parts = []
                for fc in calls:
                    args = dict(fc.args or {})
                    result = self.dispatcher.execute(fc.name, args)
                    found = self.registry.find_tool(fc.name)
                    tool_calls.append({"name": fc.name, "business": found[0]["id"] if found else None,
                                       "args": args, "ok": bool(result.get("ok"))})
                    parts.append(types.Part.from_function_response(
                        name=fc.name, response={"result": json.loads(json.dumps(result, default=str))}))
                contents.append(types.Content(role="user", parts=parts))
        except Exception as exc:
            if not tool_calls:
                raise  # nothing happened yet: the orchestrator may safely fall back to the offline agent
            # tools already ran; don't re-run the request offline (it could double-book), report instead
            reply = ("I completed some steps but then lost the connection to the AI service "
                     f"({type(exc).__name__}). Here's what was done: "
                     + ", ".join(f"{c['name']} ({'ok' if c['ok'] else 'failed'})" for c in tool_calls)
                     + ". Check the dashboard for the latest status.")
        if not reply:
            reply = ("I've completed the requested steps." if tool_calls
                     else "Sorry, I couldn't come up with an answer. Could you rephrase?")
        domain = next((c["business"] for c in reversed(tool_calls) if c["business"]), "general")
        return {"reply": reply, "domain": domain, "tool_calls": tool_calls}
