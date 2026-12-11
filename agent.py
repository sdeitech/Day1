"""The booking agent: a tool-use loop on the Claude Messages API."""

import json
from typing import Callable

import anthropic

from config import Settings
from contexts.base import BookingContext, ToolError

# Re-runs a refused request on a suitable fallback model inside the same call.
FALLBACK_BETA = "server-side-fallback-2026-07-01"
MAX_TOOL_ROUNDS = 15


class BookingAgent:
    def __init__(
        self,
        settings: Settings,
        context: BookingContext,
        confirm: Callable[[str, dict], bool],
        on_tool_call: Callable[[str, dict], None] | None = None,
    ):
        self.client = anthropic.Anthropic(api_key=settings.api_key)
        self.settings = settings
        self.context = context
        self.confirm = confirm
        self.on_tool_call = on_tool_call or (lambda name, args: None)
        self.messages: list[dict] = []
        self.tools = [t.to_api() for t in context.tools]

    def send(self, user_text: str) -> str:
        """Send one user message, run any tool calls Claude makes, and return Claude's reply.

        If the API call fails, the conversation is rolled back to before this message,
        so the user can simply try again.
        """
        start = len(self.messages)
        self.messages.append({"role": "user", "content": user_text})
        try:
            return self._run_turn()
        except anthropic.APIError:
            del self.messages[start:]
            raise

    def _run_turn(self) -> str:
        for _ in range(MAX_TOOL_ROUNDS):
            response = self.client.beta.messages.create(
                model=self.settings.model,
                max_tokens=16000,
                system=self.context.system_prompt,
                tools=self.tools,
                messages=self.messages,
                output_config={"effort": self.settings.effort},
                betas=[FALLBACK_BETA],
                fallbacks="default",
            )
            # Keep the full content (thinking, tool_use, fallback blocks) for the next request.
            self.messages.append({"role": "assistant", "content": response.content})

            if response.stop_reason == "refusal":
                return "Sorry, I can't help with that request."
            if response.stop_reason != "tool_use":
                text = "\n".join(b.text for b in response.content if b.type == "text").strip()
                if response.stop_reason == "max_tokens":
                    text += "\n[Reply was cut off.]"
                return text or "(no reply)"

            tool_results = [
                self._run_tool(block) for block in response.content if block.type == "tool_use"
            ]
            # All results go back together in one user message.
            self.messages.append({"role": "user", "content": tool_results})

        return "Sorry, that took too many steps. Could you rephrase your request?"

    def _run_tool(self, block) -> dict:
        tool = self.context.tool(block.name)
        args = block.input if isinstance(block.input, dict) else {}
        self.on_tool_call(block.name, args)

        def result(content: str, is_error: bool = False) -> dict:
            return {"type": "tool_result", "tool_use_id": block.id, "content": content, "is_error": is_error}

        if tool is None:
            return result(f"Unknown tool '{block.name}'.", True)
        if tool.needs_confirmation and not self.confirm(tool.name, args):
            return result("The user did not confirm, so nothing was changed. Ask what they want to change.", True)
        try:
            return result(json.dumps(tool.handler(**args), default=str))
        except ToolError as e:
            return result(str(e), True)
        except TypeError as e:  # wrong or missing arguments
            return result(f"Invalid arguments: {e}", True)
