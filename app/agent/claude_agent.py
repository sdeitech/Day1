"""LLM agent: Claude (Anthropic Messages API) tool use over every tool in the registry."""
from __future__ import annotations

import json
from datetime import date
from typing import Any, Callable

from app.agent.prompt import build_system_instruction
from app.services.dispatcher import ToolDispatcher
from app.services.registry import BusinessRegistry

MAX_STEPS = 6
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class ClaudeAgent:
    def __init__(self, model: str, registry: BusinessRegistry, dispatcher: ToolDispatcher, effort: str = "medium",
                 api_key: str | None = None, client: Any = None, today: Callable[[], date] = date.today):
        self.model = model
        self.effort = effort
        self.registry = registry
        self.dispatcher = dispatcher
        self.today = today
        self.api_key = api_key
        self._client = client

    @property
    def client(self):
        if self._client is None:
            import anthropic  # imported lazily so the app runs without the SDK in other modes

            # with no api_key the SDK resolves ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN / an `ant auth login` profile
            self._client = anthropic.Anthropic(api_key=self.api_key) if self.api_key else anthropic.Anthropic()
        return self._client

    def tools(self) -> list[dict]:
        tools = []
        for b in self.registry.list():
            for t in b["tools"]:
                tools.append({
                    "name": t["name"],
                    "description": f"[{b['name']}] {t['description']}",
                    "input_schema": {
                        "type": "object",
                        "properties": {name: {"type": spec["type"], "description": spec["description"]}
                                       for name, spec in t["parameters"].items()},
                        "required": t["required"],
                    },
                })
        return tools

    def respond(self, history: list[dict], message: str) -> dict:
        messages: list[dict] = [{"role": "user" if m["role"] == "user" else "assistant", "content": m["content"]}
                                for m in history]
        messages.append({"role": "user", "content": message})
        system, tools = build_system_instruction(self.registry, self.today()), self.tools()

        tool_calls: list[dict] = []
        reply = None
        try:
            for _ in range(MAX_STEPS):
                response = self.client.beta.messages.create(
                    model=self.model,
                    max_tokens=16000,
                    system=system,
                    tools=tools,
                    messages=messages,
                    output_config={"effort": self.effort},
                    cache_control={"type": "ephemeral"},  # tools + system are stable: cache them across turns
                    betas=[FALLBACK_BETA],
                    fallbacks="default",  # on a policy decline the API retries on a fallback model in-call
                )
                if response.stop_reason == "refusal":
                    # the server-side fallback also declined; answer instead of retrying elsewhere
                    reply = "Sorry, I can't help with that request. I can book appointments or place flower orders."
                    break
                # keep the whole content (thinking/fallback blocks included) for the next step of this turn
                messages.append({"role": "assistant", "content": response.content})
                if response.stop_reason == "pause_turn":
                    continue
                uses = [b for b in response.content if b.type == "tool_use"]
                if response.stop_reason != "tool_use" or not uses:
                    reply = "\n".join(b.text for b in response.content if b.type == "text").strip()
                    break
                results = []
                for block in uses:
                    args = dict(block.input or {})
                    result = self.dispatcher.execute(block.name, args)
                    found = self.registry.find_tool(block.name)
                    tool_calls.append({"name": block.name, "business": found[0]["id"] if found else None,
                                       "args": args, "ok": bool(result.get("ok"))})
                    results.append({"type": "tool_result", "tool_use_id": block.id,
                                    "content": json.dumps(result, default=str),
                                    "is_error": not result.get("ok")})
                messages.append({"role": "user", "content": results})  # all results in one message
        except Exception as exc:
            if not tool_calls:
                raise  # nothing happened yet: the orchestrator may safely try the next provider
            # tools already ran; don't re-run the request elsewhere (it could double-book), report instead
            reply = ("I completed some steps but then lost the connection to the AI service "
                     f"({type(exc).__name__}). Here's what was done: "
                     + ", ".join(f"{c['name']} ({'ok' if c['ok'] else 'failed'})" for c in tool_calls)
                     + ". Check the dashboard for the latest status.")
        if not reply:
            reply = ("I've completed the requested steps." if tool_calls
                     else "Sorry, I couldn't come up with an answer. Could you rephrase?")
        domain = next((c["business"] for c in reversed(tool_calls) if c["business"]), "general")
        return {"reply": reply, "domain": domain, "tool_calls": tool_calls}
