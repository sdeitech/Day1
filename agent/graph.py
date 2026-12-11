"""LangGraph routing, with Claude reached through the Claude Agent SDK.

    START -> router -> booking | florist | general -> END

- router: a one-shot Agent SDK query with structured output that picks a specialist.
- specialist: an Agent SDK query with only that domain's tools (in-process MCP
  server) and none of Claude Code's built-in tools. The SDK runs the tool loop.

The Agent SDK runs Claude Code under the hood, so it signs in with this
machine's Claude Code login: no API key or .env needed.

Memory: each (conversation, specialist) pair keeps its own Agent SDK session and
resumes it on the next turn. A specialist joining mid-conversation gets the
recent transcript so it knows what was already said.
"""

import operator
import os
from collections.abc import AsyncIterator, Callable
from datetime import date
from typing import Annotated, Any, TypedDict

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ResultMessage,
    TextBlock,
    ToolResultBlock,
    ToolUseBlock,
    UserMessage,
    query,
)
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph

from agent import store
from agent.domains import DOMAINS, Domain
from agent.sdk_tools import make_server, tool_names

MODEL = os.environ.get("AGENT_MODEL")  # e.g. "opus"; unset = Claude Code's default
MAX_TURNS = 12

QueryFn = Callable[..., AsyncIterator[Any]]


def _merge(a: dict, b: dict) -> dict:
    return {**a, **b}


class State(TypedDict, total=False):
    transcript: Annotated[list[dict], operator.add]  # [{"role": "user"|"assistant", "text": ...}]
    domain: str
    sessions: Annotated[dict[str, str], _merge]  # specialist name -> Agent SDK session id
    steps: list[dict]  # tool calls and results from the latest turn, for display


class AgentError(RuntimeError):
    pass


def last_reply(state: State) -> str:
    return state["transcript"][-1]["text"]


def _render(transcript: list[dict], last_n: int = 10) -> str:
    return "\n".join(f"{'User' if t['role'] == 'user' else 'Assistant'}: {t['text']}" for t in transcript[-last_n:])


def _options(**kw) -> ClaudeAgentOptions:
    return ClaudeAgentOptions(
        tools=[],                  # no built-in Claude Code tools (no shell, no files)
        strict_mcp_config=True,    # ignore any MCP servers configured on this machine
        setting_sources=[],        # ignore local Claude Code settings and CLAUDE.md
        cwd=str(store.data_dir()),  # run outside the code repo so Claude doesn't treat it as a workspace
        model=MODEL,
        **kw,
    )


def _check(result: ResultMessage | None) -> ResultMessage:
    if result is None:
        raise AgentError("Claude returned no result.")
    if result.is_error:
        raise AgentError(result.result or ", ".join(result.errors or []) or result.subtype)
    return result


def make_router(domains: dict[str, Domain], run_query: QueryFn):
    menu = "\n".join(f"- {d.name}: {d.description}" for d in domains.values())
    schema = {
        "type": "object",
        "properties": {"domain": {"type": "string", "enum": list(domains)}},
        "required": ["domain"],
        "additionalProperties": False,
    }

    async def router(state: State) -> dict:
        prompt = (
            "Route the latest user message to one specialist. If it continues an "
            "ongoing task, keep the same specialist.\n\nSpecialists:\n"
            f"{menu}\n\nConversation:\n{_render(state['transcript'])}"
        )
        options = _options(
            system_prompt="You route messages for a multi-business assistant. Answer only with the routing decision.",
            output_format={"type": "json_schema", "schema": schema},
            max_turns=3,
        )
        result = None
        async for msg in run_query(prompt=prompt, options=options):
            if isinstance(msg, ResultMessage):
                result = msg
        out = _check(result).structured_output or {}
        domain = out.get("domain") if isinstance(out, dict) else None
        return {"domain": domain if domain in domains else "general"}

    return router


def make_specialist(domain: Domain, today: str, run_query: QueryFn):
    server = make_server(domain.name, domain.tools) if domain.tools else None
    allowed = tool_names(domain.name, domain.tools)
    system = domain.system_prompt.format(today=today)

    async def specialist(state: State) -> dict:
        session = state.get("sessions", {}).get(domain.name)
        latest = state["transcript"][-1]["text"]
        if session:
            prompt = latest
        else:
            earlier = state["transcript"][:-1]
            prompt = (f"Conversation so far (handled by other assistants):\n{_render(earlier)}\n\n"
                      f"Latest message: {latest}") if earlier else latest
        options = _options(
            system_prompt=system,
            mcp_servers={domain.name: server} if server else {},
            allowed_tools=allowed,
            max_turns=MAX_TURNS,
            resume=session,
        )
        steps, result = [], None
        async for msg in run_query(prompt=prompt, options=options):
            if isinstance(msg, AssistantMessage):
                for b in msg.content:
                    if isinstance(b, ToolUseBlock):
                        name = b.name.removeprefix(f"mcp__{domain.name}__")
                        args = ", ".join(f"{k}={v!r}" for k, v in b.input.items())
                        steps.append({"kind": "call", "text": f"{name}({args})"})
            elif isinstance(msg, UserMessage) and isinstance(msg.content, list):
                for b in msg.content:
                    if isinstance(b, ToolResultBlock):
                        content = b.content
                        if isinstance(content, list):
                            content = "".join(c.get("text", "") for c in content)
                        steps.append({"kind": "result", "text": content or ""})
            elif isinstance(msg, ResultMessage):
                result = msg
        result = _check(result)
        return {
            "transcript": [{"role": "assistant", "text": result.result or ""}],
            "sessions": {domain.name: result.session_id},
            "steps": steps,
        }

    return specialist


def build_graph(domains: dict[str, Domain] = DOMAINS, run_query: QueryFn = query, checkpointer=None):
    today = date.today().isoformat()
    g = StateGraph(State)
    g.add_node("router", make_router(domains, run_query))
    for d in domains.values():
        g.add_node(d.name, make_specialist(d, today, run_query))
        g.add_edge(d.name, END)
    g.add_edge(START, "router")
    g.add_conditional_edges("router", lambda s: s["domain"], list(domains))
    return g.compile(checkpointer=checkpointer or InMemorySaver())


async def ask(graph, thread_id: str, text: str) -> dict:
    """Send one user message; returns {"domain", "reply", "steps"}."""
    config = {"configurable": {"thread_id": thread_id}}
    state = await graph.ainvoke({"transcript": [{"role": "user", "text": text}], "steps": []}, config)
    return {"domain": state["domain"], "reply": last_reply(state), "steps": state.get("steps", [])}
