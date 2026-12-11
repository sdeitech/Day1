"""Runs the real graph and the real tool adapter with a scripted stand-in for
claude_agent_sdk.query, so no Claude login or network is needed."""

import asyncio
from datetime import date, timedelta

from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, ToolResultBlock, ToolUseBlock, UserMessage

from agent.domains import DOMAINS
from agent.graph import ask, build_graph
from agent.sdk_tools import to_sdk_tool
from agent.tools import booking

TOMORROW = (date.today() + timedelta(days=1)).isoformat()


def result(text=None, structured=None, session="s1", error=False):
    return ResultMessage(subtype="success", duration_ms=1, duration_api_ms=1, is_error=error, num_turns=1,
                         session_id=session, result=text, structured_output=structured)


class FakeClaude:
    """Each call pops a scripted turn. A turn is a list of ("tool", name, args) or ("reply", text)."""

    def __init__(self, routes, turns):
        self.routes, self.turns, self.calls = list(routes), list(turns), []

    async def __call__(self, prompt, options):
        self.calls.append((prompt, options))
        if options.output_format:  # router
            yield result(structured={"domain": self.routes.pop(0)})
            return
        domain = next(iter(options.mcp_servers), None)
        tools = {f.__name__: to_sdk_tool(f) for f in DOMAINS[domain].tools} if domain else {}
        for step in self.turns.pop(0):
            if step[0] == "tool":
                _, name, args = step
                yield AssistantMessage(content=[ToolUseBlock(id="t", name=name, input=args)], model="m")
                out = await tools[name].handler(args)
                yield UserMessage(content=[ToolResultBlock(tool_use_id="t", content=out["content"])])
            else:
                yield AssistantMessage(content=[TextBlock(text=step[1])], model="m")
                yield result(text=step[1], session=f"sess-{len(self.calls)}")


def run(coro):
    return asyncio.run(coro)


def test_tool_adapter_builds_schema_and_reports_errors():
    t = to_sdk_tool(booking.book_appointment)
    assert set(t.input_schema["required"]) == {"customer_name", "phone", "service", "date", "time"}
    out = run(t.handler({"customer_name": "A"}))
    assert out["is_error"] is True and "Error" in out["content"][0]["text"]


def test_booking_turn_uses_only_its_tools_and_no_builtins():
    fake = FakeClaude(["booking"], [[
        ("tool", "book_appointment", dict(customer_name="Asha", phone="999", service="haircut", date=TOMORROW, time="11:00")),
        ("reply", "Booked APT-0001."),
    ]])
    out = run(ask(build_graph(run_query=fake), "t1", "Book a haircut for Asha tomorrow 11am, 999"))

    assert out["domain"] == "booking" and out["reply"] == "Booked APT-0001."
    assert out["steps"][0]["text"].startswith("book_appointment(")
    assert "Booked APT-0001" in out["steps"][1]["text"]
    opts = fake.calls[1][1]
    assert opts.tools == [] and opts.strict_mcp_config and opts.setting_sources == []
    assert opts.allowed_tools == [f"mcp__booking__{f.__name__}" for f in DOMAINS["booking"].tools]


def test_sessions_resume_and_new_specialist_gets_history():
    fake = FakeClaude(["general", "general", "florist"],
                      [[("reply", "Hi!")], [("reply", "Sure.")], [("reply", "Here is our catalog.")]])
    graph = build_graph(run_query=fake)
    run(ask(graph, "t2", "hello"))
    run(ask(graph, "t2", "thanks"))
    out = run(ask(graph, "t2", "what flowers do you sell?"))
    assert out["domain"] == "florist"
    general_2nd = fake.calls[3][1]
    assert general_2nd.resume == "sess-2"  # same specialist resumes its session
    florist_prompt, florist_opts = fake.calls[5]
    assert florist_opts.resume is None and "Assistant: Hi!" in florist_prompt  # new specialist sees history
