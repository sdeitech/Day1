"""A starter AI agent built on the Claude Agent SDK.

What it does
------------
A chat assistant that can:
  * read and search files in this folder (built-in Read / Glob / Grep tools)
  * search and read the web (built-in WebSearch / WebFetch tools)
  * save and recall notes (two custom tools defined below)

Claude decides which tool to call and when; the SDK runs the agent loop
(think -> call tool -> read result -> repeat) for you.

Run
---
    uv run agent.py --mock          # mock mode: no API key, no cost (see mock_client.py)

    export ANTHROPIC_API_KEY=your-key
    uv run agent.py                 # real mode: Claude answers

If no API key is set, the agent starts in mock mode by itself.
"""

import asyncio
import json
import os
import sys
from datetime import datetime
from pathlib import Path

from claude_agent_sdk import (
    AssistantMessage,
    ClaudeAgentOptions,
    ClaudeSDKClient,
    ResultMessage,
    TextBlock,
    ToolUseBlock,
    create_sdk_mcp_server,
    tool,
)

from mock_client import MockClient

PROJECT_DIR = Path(__file__).parent
NOTES_FILE = PROJECT_DIR / "notes.json"

SYSTEM_PROMPT = """You are a helpful research assistant.
- Use web search when the user asks about current facts you are unsure of, and cite the sources you used.
- Use the files in the working folder when the user asks about them.
- When the user asks you to remember something, save it with the save_note tool.
- Keep answers short and clear."""


# ---------------------------------------------------------------------------
# Custom tools. Each one is an async function decorated with @tool(name,
# description, input_schema). Claude reads the description to decide when to
# use it, so write it the way you would explain the tool to a colleague.
# ---------------------------------------------------------------------------

def _load_notes() -> list[dict]:
    if NOTES_FILE.exists():
        return json.loads(NOTES_FILE.read_text())
    return []


@tool("save_note", "Save a short note for the user so it can be recalled later.", {"text": str})
async def save_note(args):
    notes = _load_notes()
    notes.append({"text": args["text"], "saved_at": datetime.now().isoformat(timespec="seconds")})
    NOTES_FILE.write_text(json.dumps(notes, indent=2))
    return {"content": [{"type": "text", "text": f"Saved note #{len(notes)}."}]}


@tool("list_notes", "List every note the user has saved so far.", {})
async def list_notes(args):
    notes = _load_notes()
    if not notes:
        text = "No notes saved yet."
    else:
        text = "\n".join(f"{i}. [{n['saved_at']}] {n['text']}" for i, n in enumerate(notes, 1))
    return {"content": [{"type": "text", "text": text}]}


# Custom tools are served to the agent as an in-process MCP server.
# Their full names become mcp__<server>__<tool>, e.g. mcp__notes__save_note.
notes_server = create_sdk_mcp_server(name="notes", version="1.0.0", tools=[save_note, list_notes])

BUILT_IN_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"]
CUSTOM_TOOLS = ["mcp__notes__save_note", "mcp__notes__list_notes"]

options = ClaudeAgentOptions(
    model="claude-opus-5-5",
    system_prompt=SYSTEM_PROMPT,
    mcp_servers={"notes": notes_server},
    tools=BUILT_IN_TOOLS,                        # the only built-in tools the agent can see
    allowed_tools=BUILT_IN_TOOLS + CUSTOM_TOOLS,  # run these without asking
    permission_mode="dontAsk",                    # deny anything not listed above
    max_turns=20,                                 # safety cap on tool-use rounds per question
    cwd=PROJECT_DIR,
)


def make_client():
    """Pick real Claude or the free mock, based on --mock and the API key."""
    if "--mock" in sys.argv:
        print("Running in MOCK mode (--mock): no API key used, no cost.")
    elif not os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY is not set, so running in MOCK mode: no cost.")
        print("Set the key to get real answers from Claude.")
    else:
        print(f"Running in REAL mode with {options.model}.")
        return ClaudeSDKClient(options=options)
    return MockClient(custom_tools=[save_note, list_notes], project_dir=PROJECT_DIR)


async def main():
    client_to_use = make_client()
    print("Agent ready. Type a question, or 'exit' to quit.\n")
    async with client_to_use as client:
        while True:
            try:
                user_input = (await asyncio.to_thread(input, "You: ")).strip()
            except EOFError:  # Ctrl-D or end of piped input
                break
            if user_input.lower() in {"exit", "quit"}:
                break
            if not user_input:
                continue

            # The client keeps the conversation, so follow-up questions have context.
            await client.query(user_input)
            async for message in client.receive_response():
                if isinstance(message, AssistantMessage):
                    for block in message.content:
                        if isinstance(block, TextBlock):
                            print(f"\nAgent: {block.text}")
                        elif isinstance(block, ToolUseBlock):
                            print(f"  [using tool: {block.name}]")
                elif isinstance(message, ResultMessage):
                    cost = message.total_cost_usd or 0
                    turns = message.num_turns
                    print(f"\n  ({turns} turn{'s' if turns != 1 else ''}, ${cost:.4f})\n")


if __name__ == "__main__":
    asyncio.run(main())
