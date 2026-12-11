"""Mock mode: a stand-in for ClaudeSDKClient that needs no API key.

It has the same methods the chat loop uses (query / receive_response) and
yields the same SDK message types, so agent.py runs unchanged. Instead of
Claude deciding what to do, simple keyword rules pick a tool:

  "remember ..." / "note: ..."         -> save_note   (real, writes notes.json)
  "my notes" / "what did I ..."        -> list_notes  (real)
  "list files"                         -> Glob        (real, lists this folder)
  "read <file>" / "summarize <file>"   -> Read        (real, shows the start of the file)
  "search ..." / "web ..."             -> WebSearch   (fake, canned answer)

Use it to try the agent's flow, test your own tools and demo the project
for free. Answers are not intelligent: that needs real mode.
"""

import re
import time
import uuid
from pathlib import Path

from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, ToolUseBlock

MOCK_MODEL = "mock"

HELP_TEXT = """[mock mode] I only understand a few kinds of request:
  - remember <something>         e.g. "remember my demo is on Friday"
  - show my notes                e.g. "what did I ask you to remember?"
  - list files
  - read <file name>             e.g. "read agent.py"
  - search <topic>               (returns a fake result)
Set ANTHROPIC_API_KEY and run without --mock for real answers."""


class MockClient:
    def __init__(self, custom_tools, project_dir: Path):
        # custom_tools: the @tool-decorated objects from agent.py, keyed by name
        self.tools = {t.name: t for t in custom_tools}
        self.project_dir = project_dir
        self.session_id = f"mock-{uuid.uuid4().hex[:8]}"
        self._pending = ""

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def query(self, prompt: str):
        self._pending = prompt

    async def receive_response(self):
        start = time.monotonic()
        tool_name, tool_input, answer = await self._decide_and_run(self._pending)

        if tool_name:
            yield AssistantMessage(
                content=[ToolUseBlock(id=f"mock_{uuid.uuid4().hex[:8]}", name=tool_name, input=tool_input)],
                model=MOCK_MODEL,
            )
        yield AssistantMessage(content=[TextBlock(text=answer)], model=MOCK_MODEL)
        yield ResultMessage(
            subtype="success",
            duration_ms=int((time.monotonic() - start) * 1000),
            duration_api_ms=0,
            is_error=False,
            num_turns=2 if tool_name else 1,
            session_id=self.session_id,
            total_cost_usd=0.0,
            result=answer,
        )

    # -- keyword "brain" ----------------------------------------------------

    async def _decide_and_run(self, prompt: str):
        text = prompt.strip()
        lower = text.lower()

        # 1. Recall notes (checked before "remember" so "what did I ask you to remember?" lands here)
        if re.search(r"\b(my notes|show notes|list notes|what did i)\b", lower):
            result = await self._call_custom("list_notes", {})
            return "mcp__notes__list_notes", {}, f"Here is what you asked me to remember:\n{result}"

        # 2. Save a note
        match = re.match(r"^(?:please\s+)?(?:remember(?:\s+that)?|save (?:a )?note|note)[\s:]+(.+)$", text, re.I)
        if match:
            note = match.group(1).strip()
            result = await self._call_custom("save_note", {"text": note})
            return "mcp__notes__save_note", {"text": note}, f"Got it. {result}"

        # 3. List files (real)
        if re.search(r"\b(list|show) (the )?files\b", lower):
            files = sorted(
                p.name for p in self.project_dir.iterdir()
                if not p.name.startswith(".") and p.name != "__pycache__"
            )
            return "Glob", {"pattern": "*"}, "Files in this folder:\n" + "\n".join(f"  {f}" for f in files)

        # 4. Read a file (real)
        if re.search(r"\b(read|summari[sz]e|open|show)\b", lower):
            for word in re.findall(r"[\w.\-/]+", text):
                path = (self.project_dir / word).resolve()
                if path.is_file() and self.project_dir.resolve() in path.parents:
                    lines = path.read_text(errors="replace").splitlines()
                    preview = "\n".join(lines[:15])
                    more = f"\n... ({len(lines) - 15} more lines)" if len(lines) > 15 else ""
                    return (
                        "Read",
                        {"file_path": str(path)},
                        f"{word} has {len(lines)} lines. It starts with:\n{preview}{more}",
                    )

        # 5. Web search (fake)
        if re.search(r"\b(search|web|google|latest|news)\b", lower):
            topic = re.sub(r"^\s*(search( the web)?( for)?|web)\s*", "", text, flags=re.I) or text
            return (
                "WebSearch",
                {"query": topic},
                f"[mock] Pretend search results for \"{topic}\":\n"
                "  1. Example article - https://example.com/1\n"
                "  2. Example article - https://example.com/2\n"
                "Real web search needs real mode.",
            )

        return None, {}, HELP_TEXT

    async def _call_custom(self, name: str, args: dict) -> str:
        result = await self.tools[name].handler(args)
        return "\n".join(block["text"] for block in result["content"] if block.get("type") == "text")
