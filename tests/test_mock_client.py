"""Mock mode: keyword routing, real local tools, and the SDK message shapes it returns."""

import json

from claude_agent_sdk import AssistantMessage, ResultMessage, TextBlock, ToolUseBlock

from conftest import ask


def tool_used(messages):
    for m in messages:
        if isinstance(m, AssistantMessage):
            for block in m.content:
                if isinstance(block, ToolUseBlock):
                    return block
    return None


def reply(messages):
    return "\n".join(
        block.text
        for m in messages if isinstance(m, AssistantMessage)
        for block in m.content if isinstance(block, TextBlock)
    )


# -- message shape: same types as the real ClaudeSDKClient --------------------

def test_tool_call_message_sequence(mock):
    messages = ask(mock, "remember buy milk")
    assert [type(m) for m in messages] == [AssistantMessage, AssistantMessage, ResultMessage]
    result = messages[-1]
    assert result.subtype == "success" and not result.is_error
    assert result.num_turns == 2
    assert result.total_cost_usd == 0.0
    assert result.session_id.startswith("mock-")


def test_no_tool_message_sequence(mock):
    messages = ask(mock, "hello")
    assert [type(m) for m in messages] == [AssistantMessage, ResultMessage]
    assert messages[-1].num_turns == 1


# -- notes (real tools) -------------------------------------------------------

def test_remember_saves_note(mock, project):
    messages = ask(mock, "remember my demo is on Friday")
    assert tool_used(messages).name == "mcp__notes__save_note"
    assert tool_used(messages).input == {"text": "my demo is on Friday"}
    assert json.loads((project / "notes.json").read_text())[0]["text"] == "my demo is on Friday"


def test_save_phrasings(mock):
    for prompt, expected in [
        ("Remember that the meeting moved", "the meeting moved"),
        ("remember: buy milk", "buy milk"),
        ("note: call Ravi", "call Ravi"),
        ("please save a note pay rent", "pay rent"),
    ]:
        assert tool_used(ask(mock, prompt)).input == {"text": expected}, prompt


def test_recall_question_lists_notes_instead_of_saving(mock):
    ask(mock, "remember demo on Friday")
    messages = ask(mock, "What did I ask you to remember?")
    assert tool_used(messages).name == "mcp__notes__list_notes"
    assert "demo on Friday" in reply(messages)


def test_show_my_notes(mock):
    assert tool_used(ask(mock, "show my notes")).name == "mcp__notes__list_notes"


# -- files (real, read-only) --------------------------------------------------

def test_list_files_hides_hidden_and_cache(mock, project):
    (project / "visible.txt").write_text("x")
    (project / ".secret").write_text("x")
    (project / "__pycache__").mkdir()
    text = reply(ask(mock, "list files"))
    assert "visible.txt" in text
    assert ".secret" not in text and "__pycache__" not in text


def test_read_short_file(mock, project):
    (project / "hello.py").write_text("print('hi')\n")
    messages = ask(mock, "read hello.py")
    assert tool_used(messages).name == "Read"
    assert "hello.py has 1 lines" in reply(messages)
    assert "print('hi')" in reply(messages)


def test_read_long_file_shows_preview_only(mock, project):
    (project / "long.txt").write_text("\n".join(f"line {i}" for i in range(1, 41)))
    text = reply(ask(mock, "summarize long.txt"))
    assert "line 15" in text and "line 16" not in text
    assert "(25 more lines)" in text


def test_read_refuses_file_outside_project(mock, project):
    (project.parent / "outside.txt").write_text("TOP SECRET")
    messages = ask(mock, "read ../outside.txt")
    assert tool_used(messages) is None
    assert "TOP SECRET" not in reply(messages)


def test_read_refuses_absolute_path(mock):
    messages = ask(mock, "read /etc/passwd")
    assert tool_used(messages) is None
    assert "root:" not in reply(messages)


def test_read_missing_file_falls_back_to_help(mock):
    assert "[mock mode]" in reply(ask(mock, "read nothing_here.py"))


# -- web search (fake) and fallback -------------------------------------------

def test_search_is_fake_and_says_so(mock):
    messages = ask(mock, "search latest Python release")
    assert tool_used(messages).name == "WebSearch"
    assert tool_used(messages).input == {"query": "latest Python release"}
    assert "[mock]" in reply(messages)


def test_unknown_request_shows_help(mock):
    messages = ask(mock, "tell me a joke")
    assert tool_used(messages) is None
    assert "[mock mode]" in reply(messages)


def test_context_manager(mock):
    import asyncio

    async def run():
        async with mock as client:
            return client

    assert asyncio.run(run()) is mock
