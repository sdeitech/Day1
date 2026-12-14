"""The agent loop: the heart of an AI agent.

    user message
        |
        v
    +--> LLM (sees conversation + tool list) ---- plain answer? ---> reply to user
    |       |
    |       | wants to call tool(s)
    |       v
    +--- run the Python function(s), add the results to the conversation
"""
import inspect
import json
from datetime import date, timedelta

from domains.base import Domain

BASE_PROMPT = """Today is {today} ({weekday}).
Calendar for the coming days (use it to convert "tomorrow", "next Monday" etc.):
{calendar}

You are a booking agent. You complete tasks by calling the tools you are given.
- Never invent ids, availability, prices or booking results; get them from tools.
- Tools take dates as YYYY-MM-DD. Always look the date up in the calendar above.
- If a tool returns an error, read it, fix the problem (or ask the user), and try again.
- Never say something is booked/ordered unless the tool returned success.
- Keep replies short and friendly.

{instructions}"""


class Agent:
    def __init__(self, domain: Domain, client, model: str, max_steps: int = 8):
        self.domain = domain
        self.client = client
        self.model = model
        self.max_steps = max_steps
        self.tools = {tool.name: tool for tool in domain.tools}
        self.tool_schemas = [tool.to_schema() for tool in domain.tools]

    def system_prompt(self) -> str:
        today = date.today()
        # Small models are bad at date maths, so hand them a ready-made calendar.
        calendar = "\n".join(
            f"- {d.strftime('%A')}: {d.isoformat()}" + (" (tomorrow)" if i == 1 else "")
            for i, d in ((i, today + timedelta(days=i)) for i in range(1, 8))
        )
        return BASE_PROMPT.format(today=today.isoformat(), weekday=today.strftime("%A"),
                                  calendar=calendar, instructions=self.domain.instructions)

    def chat(self, history: list[dict], user_text: str) -> tuple[str, list[dict]]:
        """Handle one user message. Updates `history` in place.

        Returns (reply_text, steps) where steps lists every tool call made,
        so the UI can show what the agent did.
        """
        history.append({"role": "user", "content": user_text})
        steps: list[dict] = []

        for _ in range(self.max_steps):
            # 1. Ask the LLM what to do next.
            response = self.client.chat.completions.create(
                model=self.model,
                messages=[{"role": "system", "content": self.system_prompt()}, *history],
                tools=self.tool_schemas,
                temperature=0.2,
            )
            message = response.choices[0].message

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
            # ...run each tool and send the result back to the LLM.
            for call in message.tool_calls:
                args, result = self.run_tool(call.function.name, call.function.arguments)
                steps.append({"tool": call.function.name, "args": args, "result": result})
                history.append({"role": "tool", "tool_call_id": call.id,
                                "content": json.dumps(result, ensure_ascii=False, default=str)})
            # 4. Loop: the LLM now sees the tool results and decides again.

        reply = "Sorry, this is taking too many steps. Could you try again with more details?"
        history.append({"role": "assistant", "content": reply})
        return reply, steps

    def run_tool(self, name: str, raw_args: str | None) -> tuple[dict, object]:
        """Run one tool safely. Errors go back to the LLM as data so it can recover."""
        try:
            args = json.loads(raw_args or "{}") or {}
        except json.JSONDecodeError:
            return {}, {"error": f"Arguments were not valid JSON: {raw_args}"}

        tool = self.tools.get(name)
        if tool is None:
            return args, {"error": f"Unknown tool '{name}'. Available: {', '.join(self.tools)}"}

        # Small models sometimes send extra arguments; keep only the ones the function accepts.
        accepted = inspect.signature(tool.func).parameters
        args = {k: v for k, v in args.items() if k in accepted}
        try:
            return args, tool.func(**args)
        except Exception as exc:  # report the problem to the LLM instead of crashing
            return args, {"error": str(exc)}
