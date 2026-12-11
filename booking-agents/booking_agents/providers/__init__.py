"""Model providers. Pick one with the LLM_PROVIDER env var: 'gemini' (default), 'openai' or 'claude'."""
from __future__ import annotations

import os
from typing import Any, Callable, Protocol

# run_tool(name, args) -> (result_json_str, is_error)
RunTool = Callable[[str, dict], tuple[str, bool]]


class Provider(Protocol):
    name: str

    def turn(self, history: list[dict], system: str, tools: list[dict],
             user_text: str, context: str, run_tool: RunTool) -> str | None:
        """Append this turn to `history` (provider-native JSON) and return the reply text.
        Return None if the model declined or gave no answer."""


def get_provider(name: str | None = None, client: Any = None) -> Provider:
    name = (name or os.environ.get("LLM_PROVIDER", "gemini")).lower()
    if name == "gemini":
        from .gemini import GeminiProvider
        return GeminiProvider(client=client)
    if name == "claude":
        from .claude import ClaudeProvider
        return ClaudeProvider(client=client)
    if name == "openai":
        from .openai import OpenAIProvider
        return OpenAIProvider(client=client)
    raise ValueError(f"Unknown LLM_PROVIDER '{name}'. Use 'gemini', 'openai' or 'claude'.")
