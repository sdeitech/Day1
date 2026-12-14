"""
Study Planner Agent  -  built with the Claude Agent SDK.

PROBLEM STATEMENT
  Students have many subjects, deadlines and limited hours. They want to just
  *talk* ("I have a DBMS exam Friday, plan my week") and get their tasks saved
  and a realistic, prioritised plan back.

HOW IT WORKS (the agent loop)
  1. You type a message.
  2. Claude reads it + the system prompt and decides: answer directly, or call a tool?
  3. If it calls a tool (e.g. add_task), the SDK runs our Python function and
     gives the result back to Claude.
  4. Claude repeats 2-3 as many times as needed, then writes the final answer.

Run:  python agent.py
"""

import asyncio

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ResultMessage,
    TextBlock,
    ToolUseBlock,
)

from tools import TOOL_NAMES, planner_server

SYSTEM_PROMPT = """You are a friendly Study Planner agent for a student.
- When the user mentions something they must study or submit, save it with add_task
  (infer priority from urgency; estimate hours if not given; ask only if the due date is missing).
- Use today to know the current date before reasoning about deadlines.
- Use list_tasks before making any plan, so the plan is based on saved data.
- When asked to plan, produce a short day-by-day schedule: earliest deadline and
  highest priority first, max ~4 study hours per day, skip tasks that are done.
- Keep answers short and clear."""

options = ClaudeAgentOptions(
    system_prompt=SYSTEM_PROMPT,
    mcp_servers={"planner": planner_server},  # our custom tools
    tools=[],                 # turn OFF Claude Code's built-in tools (Bash, Read, Write...)
    allowed_tools=TOOL_NAMES, # our tools run without asking for permission
    max_turns=15,             # safety limit on the loop
)


async def main() -> None:
    print("Study Planner Agent  (type 'exit' to quit)\n")
    # ClaudeSDKClient keeps the conversation (memory) across messages.
    async with ClaudeSDKClient(options=options) as client:
        while True:
            user = input("You: ").strip()
            if user.lower() in {"exit", "quit"}:
                break
            if not user:
                continue

            await client.query(user)
            async for msg in client.receive_response():
                if isinstance(msg, AssistantMessage):
                    for block in msg.content:
                        if isinstance(block, ToolUseBlock):
                            # Shows the agent "acting" - great for learning.
                            print(f"   [tool] {block.name.split('__')[-1]} {block.input}")
                        elif isinstance(block, TextBlock):
                            print(f"Agent: {block.text}")
                elif isinstance(msg, ResultMessage):
                    print(f"   [done in {msg.num_turns} turns]\n")


if __name__ == "__main__":
    asyncio.run(main())
