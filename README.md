# Research Assistant Agent

An AI assistant you chat with in the terminal. It searches the web, reads files in its
folder, and saves notes so it can remember things between sessions. It is built on the
**Claude Agent SDK** (`claude-agent-sdk`) with **Claude Opus 5.5** (`claude-opus-5-5`):
Claude decides which tool to use, and the SDK runs the agent loop.

## Quick start

Needs [uv](https://docs.astral.sh/uv/) and Python 3.12+.

```bash
uv sync                          # create .venv and install dependencies
uv run agent.py --mock           # mock mode: no API key, no cost
```

With Claude (get a key from the [Claude Console](https://platform.claude.com/)):

```bash
export ANTHROPIC_API_KEY=your-key
uv run agent.py                  # real mode
```

The agent prints which mode it's in when it starts. Type `exit`, `quit` or press Ctrl-D to leave.
The SDK reads the key from the environment only; it does not load `.env` files.

### Mock mode

`--mock` swaps Claude for a keyword-based stand-in (`mock_client.py`). It makes no API calls,
needs no key and costs nothing. If `ANTHROPIC_API_KEY` is not set, the agent starts in mock
mode by itself. The mock returns the same SDK message types as the real client, so the chat
loop is the same code in both modes. The note and file tools are real; web search returns
placeholder results. Use it for demos and tests.

Mock mode understands only simple phrasing:

| You type | Tool used | Real or fake |
|---|---|---|
| `remember my demo is on Friday` (also `remember that ...`, `note: ...`) | `save_note` | Real, writes `notes.json` |
| `what did I ask you to remember?`, `show my notes` | `list_notes` | Real |
| `list files` | `Glob` | Real, lists this folder |
| `read agent.py`, `summarize agent.py` | `Read` | Real, first 15 lines, this folder only |
| `search latest Python release` | `WebSearch` | Fake results |
| anything else | – | Shows a help message |

### Example conversation

```
You: remember my demo is on Friday
  [using tool: mcp__notes__save_note]

Agent: Got it. Saved note #1.

  (2 turns, $0.0000)

You: what did I ask you to remember?
  [using tool: mcp__notes__list_notes]

Agent: Here is what you asked me to remember:
1. [2026-12-11T13:14:46] my demo is on Friday
```

## Architecture

```
agent.py           Agent: system prompt, custom tools, options, mode selection, chat loop
mock_client.py     Offline keyword-based stand-in for Claude (--mock)
tests/             34 tests; no API key or network needed
pyproject.toml     Project and dependencies (uv)
notes.json         Saved notes (created on first use, git-ignored)
```

**How a message is handled:**

```
You ask → Claude thinks → picks a tool → reads the result → thinks again → … → answer
```

The SDK runs this loop. `agent.py` supplies three things:

1. **System prompt:** the agent's role and rules (cite sources, save notes when asked, be brief).
2. **Tools:** built-in SDK tools plus two custom ones. The custom tools are written with the
   SDK's `@tool` decorator and served to the agent as an in-process MCP server named `notes`.
3. **Permissions:** which tools exist and which run without asking.

`ClaudeSDKClient` keeps the conversation, so follow-up questions have context. After each
answer the agent prints the tools it used, the number of turns and the cost.

### Tools

| Tool | Purpose | Source |
|---|---|---|
| WebSearch | Search the web | Built into the SDK |
| WebFetch | Read a web page | Built into the SDK |
| Read | Read a file | Built into the SDK |
| Glob | Find files by name pattern | Built into the SDK |
| Grep | Search inside files | Built into the SDK |
| save_note | Save a note to `notes.json` | Custom (`agent.py`) |
| list_notes | List saved notes | Custom (`agent.py`) |

## Safety design

- **Read-only.** The agent sees only the seven tools above (`tools=`). It has no Edit, Write
  or Bash tool, so it cannot change files or run commands.
- **Deny by default.** `permission_mode="dontAsk"` denies any tool that is not on the
  `allowed_tools` list instead of asking.
- **Step cap.** `max_turns=20` limits tool-use rounds per question, so a confused agent
  cannot loop forever and run up cost.
- **Folder limit in mock mode.** The mock reads files only inside the project folder; paths
  such as `../file` or `/etc/passwd` are refused.
- **No secrets in code.** The API key comes from the environment only. `notes.json` and
  `.env` are git-ignored.

## Configuration

Everything is at the top of `agent.py`:

- `SYSTEM_PROMPT`: the agent's role and rules
- `model=`: the Claude model (`claude-opus-5-5`)
- `BUILT_IN_TOOLS`, `CUSTOM_TOOLS`: which tools the agent has
- `max_turns=`: step cap per question

### Adding a tool

1. Write an async function in `agent.py` with the `@tool(name, description, input_schema)`
   decorator. It returns `{"content": [{"type": "text", "text": ...}]}`. Claude reads the
   description to decide when to use it.
2. Add it to `create_sdk_mcp_server(..., tools=[...])` and add `mcp__notes__<name>` to
   `CUSTOM_TOOLS`.
3. Add a keyword rule for it in `MockClient._decide_and_run` (`mock_client.py`) so it works
   in mock mode, and add tests.

## Testing

```bash
uv run pytest -q
```

Every test runs in a temporary folder, so your own `notes.json` is never touched. No API key
or network is needed.

| File | Tests | Covers |
|---|---|---|
| `test_tools.py` | 6 | Saving and listing notes, numbering, notes persisting across sessions, Unicode text, tool definitions |
| `test_mock_client.py` | 15 | Same message types as the real client, every keyword rule and phrasing, recall vs. save, hidden files, long-file preview, refusing paths outside the folder, fake search, help fallback |
| `test_agent.py` | 13 | Model and safety settings (read-only tools, deny by default, step cap), mode selection (`--mock`, no key, key), full chat conversations, blank input, `exit` and Ctrl-D |

## Next steps

- Add tools for a real use case: a database, a company API or internal documents.
- Allow edits (`Edit`, `Bash`) only once the agent is trusted, and use SDK hooks to check or
  log each tool call before it runs.
- For a fixed multi-step workflow (step A → check → step B), use LangGraph and call this
  agent from one of its steps.
- To serve it to other people, put it behind a web API instead of the terminal.
