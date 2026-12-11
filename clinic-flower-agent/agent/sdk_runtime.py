"""Second runtime: the same agent on the Claude Agent SDK.

The Agent SDK drives Claude Code's agent loop and can use an existing Claude Code login, so this
runtime works without an ANTHROPIC_API_KEY. It reuses everything deterministic from the main
runtime: the 20 ToolSpecs, the ToolExecutor (validation, approval gate, retries) and the services.
Only the loop itself is supplied by the SDK instead of orchestrator.py.
"""

from __future__ import annotations

import asyncio
import threading
from typing import Any

from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ClaudeSDKClient, ResultMessage, TextBlock,
                              ThinkingBlock, create_sdk_mcp_server, tool)

from .config import Settings
from .orchestrator import AgentEvents, ToolCallRecord, TurnResult
from .prompts import SYSTEM_PROMPT, memory_block
from .services import Services
from .tools import TOOLS, ApprovalDecision, ApprovalRequest, ToolExecutor, ToolSpec
from .tools.executor import Approver

SERVER_NAME = "clinic_flourish"


def mcp_tool_name(name: str) -> str:
    return f"mcp__{SERVER_NAME}__{name}"


class SDKClinicFlowerAgent:
    """Same public shape as ClinicFlowerAgent (async): `await chat(text)` -> TurnResult."""

    def __init__(self, settings: Settings, services: Services, approver: Approver,
                 events: AgentEvents | None = None, model: str | None = None):
        self.settings = settings
        self.services = services
        self.events = events or AgentEvents()
        self._approval_lock = threading.Lock()  # one approval prompt at a time even if tools run concurrently

        def serialized_approver(request: ApprovalRequest) -> ApprovalDecision:
            with self._approval_lock:
                return approver(request)

        self.executor = ToolExecutor(services, settings.user_id, serialized_approver,
                                     max_retries=settings.tool_max_retries,
                                     retry_base_delay=settings.tool_retry_base_delay)
        self._records: list[ToolCallRecord] = []
        server = create_sdk_mcp_server(name=SERVER_NAME, version="1.0.0",
                                       tools=[self._wrap(spec) for spec in TOOLS])
        system = SYSTEM_PROMPT + "\n\n" + memory_block(services.common.get_user_preferences(settings.user_id))
        self.options = ClaudeAgentOptions(
            system_prompt=system,
            mcp_servers={SERVER_NAME: server},
            tools=[],                    # no built-in Claude Code tools (files, shell, web)
            allowed_tools=[mcp_tool_name(t.name) for t in TOOLS],
            setting_sources=[],          # don't load the user's own Claude Code settings or hooks
            max_turns=settings.max_iterations,
            model=model,
        )
        self._client: ClaudeSDKClient | None = None
        self.total_cost_usd = 0.0

    def _wrap(self, spec: ToolSpec):
        async def handler(args: dict[str, Any]) -> dict[str, Any]:
            self.events.on_tool_call(spec.name, args)
            outcome = await asyncio.to_thread(self.executor.run, spec.name, args)
            self.events.on_tool_result(spec.name, outcome)
            self._records.append(ToolCallRecord(spec.name, args, outcome.is_error, outcome.attempts,
                                                outcome.approved, outcome.content))
            result: dict[str, Any] = {"content": [{"type": "text", "text": outcome.content}]}
            if outcome.is_error:
                result["is_error"] = True
            return result

        return tool(spec.name, spec.description, spec.input_schema)(handler)

    async def __aenter__(self) -> "SDKClinicFlowerAgent":
        self._client = ClaudeSDKClient(options=self.options)
        await self._client.connect()
        return self

    async def __aexit__(self, *exc) -> None:
        if self._client is not None:
            await self._client.disconnect()
            self._client = None

    async def chat(self, user_text: str) -> TurnResult:
        if self._client is None:
            raise RuntimeError("Use `async with SDKClinicFlowerAgent(...) as agent:`")
        start = len(self._records)
        texts: list[str] = []
        stop, turns, usage = "end_turn", 0, {}
        await self._client.query(user_text)
        async for message in self._client.receive_response():
            if isinstance(message, AssistantMessage):
                for block in message.content:
                    if isinstance(block, TextBlock) and block.text.strip():
                        texts.append(block.text)
                        self.events.on_text(block.text)
                    elif isinstance(block, ThinkingBlock) and block.thinking:
                        self.events.on_thinking(block.thinking)
            elif isinstance(message, ResultMessage):
                turns = message.num_turns
                usage = dict(message.usage or {})
                self.total_cost_usd += message.total_cost_usd or 0.0
                if message.is_error:
                    stop = message.subtype or "error"
        return TurnResult(texts[-1] if texts else "", stop, turns, self._records[start:], usage)
