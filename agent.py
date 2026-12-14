"""The agent loop: the heart of an AI agent.

    user message
        |
        v
    +--> LLM (sees conversation + tools from ALL connected MCP servers)
    |       |
    |       +---- plain answer? ---> reply to user
    |       |
    |       | wants to call tool(s), e.g. flowers__place_order
    |       v
    +--- route the call to the right MCP server, add its result to the conversation

One agent, many businesses: the LLM picks which business's tools to use.
Tool names are prefixed with the server key ("clinic__", "flowers__") so two
servers can have tools with the same name without clashing.

Compared to v1_direct_tools/agent.py the loop is identical. The only change:
tools are DISCOVERED from MCP servers and CALLED over MCP, instead of being
Python functions inside this app.
"""
import json
from datetime import date, timedelta

from llm import LLM
from mcp_host import MCPConnection

BASE_PROMPT = """Today is {today} ({weekday}).
Calendar for the coming days (use it to convert "tomorrow", "next Monday" etc.):
{calendar}

You are a booking agent for several businesses (listed below). You complete tasks by calling tools.
Each tool name starts with the business it belongs to, e.g. clinic__... or flowers__...
- Work out which business the user needs and use that business's tools. One conversation
  (even one message) can involve several businesses; handle each request in turn.
- If the user asks for something none of the businesses offer, say what you can help with.
- Never invent ids, availability, prices or booking results; get them from tools.
- Tools take dates as YYYY-MM-DD. Always look the date up in the calendar above.
- If a tool returns an error, read it, fix the problem (or ask the user), and try again.
- Never say something is booked/ordered unless the tool returned success.
- Keep replies short and friendly.

{businesses}"""


class Agent:
    def __init__(self, servers: list[MCPConnection], llm: LLM, max_steps: int = 10):
        self.servers = servers        # MCP connections, one per business
        self.llm = llm
        self.max_steps = max_steps

        # Merge the tools of all servers into one list for the LLM.
        self.routes: dict[str, tuple[MCPConnection, str]] = {}  # name LLM sees -> (server, real tool name)
        self.tool_schemas: list[dict] = []
        for server in servers:
            for schema in server.tool_schemas():
                real_name = schema["function"]["name"]
                exposed_name = f"{server.key}__{real_name}"
                schema["function"]["name"] = exposed_name
                schema["function"]["description"] = f"[{server.name}] {schema['function']['description']}"
                self.routes[exposed_name] = (server, real_name)
                self.tool_schemas.append(schema)

    def system_prompt(self) -> str:
        today = date.today()
        # Small models are bad at date maths, so hand them a ready-made calendar.
        calendar = "\n".join(
            f"- {d.strftime('%A')}: {d.isoformat()}" + (" (tomorrow)" if i == 1 else "")
            for i, d in ((i, today + timedelta(days=i)) for i in range(1, 8))
        )
        businesses = "\n\n".join(
            f"## {s.name} (tools: {s.key}__*)\n{s.instructions}" for s in self.servers
        )
        return BASE_PROMPT.format(today=today.isoformat(), weekday=today.strftime("%A"),
                                  calendar=calendar, businesses=businesses)

    def chat(self, history: list[dict], user_text: str) -> tuple[str, list[dict]]:
        """Handle one user message. Updates `history` in place.

        Returns (reply_text, steps) where steps lists every tool call made,
        so the UI can show what the agent did.
        """
        history.append({"role": "user", "content": user_text})
        steps: list[dict] = []

        for _ in range(self.max_steps):
            # 1. Ask the LLM what to do next.
            message = self.llm.complete(
                messages=[{"role": "system", "content": self.system_prompt()}, *history],
                tools=self.tool_schemas,
            )

            # 2. No tool call -> the LLM is answering the user. Done.
            if not message.tool_calls:
                reply = message.content or "Sorry, I didn't get that. Could you rephrase?"
                history.append({"role": "assistant", "content": reply})
                return reply, steps

            # 3. The LLM wants tools. Remember its request...
            history.append({
                "role": "assistant",
                "content": message.content or "",
                "tool_calls": [
                    {"id": call.id, "type": "function",
                     "function": {"name": call.function.name, "arguments": call.function.arguments}}
                    for call in message.tool_calls
                ],
            })
            # ...send each call to its MCP server and give the result back to the LLM.
            for call in message.tool_calls:
                args, result = self.run_tool(call.function.name, call.function.arguments)
                server, real_name = self.routes.get(call.function.name, (None, call.function.name))
                steps.append({"server": server.key if server else None, "tool": real_name,
                              "args": args, "result": result})
                history.append({"role": "tool", "tool_call_id": call.id,
                                "content": json.dumps(result, ensure_ascii=False, default=str)})
            # 4. Loop: the LLM now sees the tool results and decides again.

        reply = "Sorry, this is taking too many steps. Could you try again with more details?"
        history.append({"role": "assistant", "content": reply})
        return reply, steps

    def run_tool(self, name: str, raw_args: str | None) -> tuple[dict, object]:
        """Route one tool call to the right MCP server. Problems go back to the LLM as data so it can recover."""
        try:
            args = json.loads(raw_args or "{}") or {}
        except json.JSONDecodeError:
            return {}, {"error": f"Arguments were not valid JSON: {raw_args}"}
        if name not in self.routes:
            return args, {"error": f"Unknown tool '{name}'. Available: {', '.join(self.routes)}"}
        server, real_name = self.routes[name]
        try:
            return args, server.call_tool(real_name, args)
        except Exception as exc:  # e.g. server crashed or timed out
            return args, {"error": f"MCP call failed: {exc}"}
