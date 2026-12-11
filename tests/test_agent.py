"""Agent configuration, mode selection and the chat loop (run end to end in mock mode)."""

import builtins
import sys

import pytest
from claude_agent_sdk import ClaudeSDKClient

import agent
from mock_client import MockClient


# -- configuration and safety settings ----------------------------------------

def test_model():
    assert agent.options.model == "claude-opus-5-5"


def test_only_read_only_built_in_tools():
    assert set(agent.options.tools) == {"Read", "Glob", "Grep", "WebSearch", "WebFetch"}
    for risky in ("Edit", "Write", "Bash", "NotebookEdit"):
        assert risky not in agent.options.tools
        assert risky not in agent.options.allowed_tools


def test_custom_tools_are_pre_approved():
    assert "mcp__notes__save_note" in agent.options.allowed_tools
    assert "mcp__notes__list_notes" in agent.options.allowed_tools
    assert "notes" in agent.options.mcp_servers


def test_unlisted_tools_are_denied_and_steps_capped():
    assert agent.options.permission_mode == "dontAsk"
    assert agent.options.max_turns == 20


def test_system_prompt_mentions_tools():
    assert "save_note" in agent.options.system_prompt


# -- mode selection -----------------------------------------------------------

def test_mock_flag_wins_even_with_key(monkeypatch):
    monkeypatch.setattr(sys, "argv", ["agent.py", "--mock"])
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    assert isinstance(agent.make_client(), MockClient)


def test_no_key_falls_back_to_mock(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["agent.py"])
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    assert isinstance(agent.make_client(), MockClient)
    assert "MOCK mode" in capsys.readouterr().out


def test_key_selects_real_client(monkeypatch, capsys):
    """Only builds the client object; nothing connects, so no API call is made."""
    monkeypatch.setattr(sys, "argv", ["agent.py"])
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    client = agent.make_client()
    assert isinstance(client, ClaudeSDKClient)
    assert client.options is agent.options
    assert "REAL mode" in capsys.readouterr().out


# -- chat loop, end to end in mock mode ---------------------------------------

@pytest.fixture
def chat(project, monkeypatch, capsys):
    """Run agent.main() with scripted keyboard input; return everything it printed."""
    monkeypatch.setattr(sys, "argv", ["agent.py", "--mock"])

    def run(*lines):
        script = list(lines)

        def fake_input(prompt=""):
            if not script:
                raise EOFError
            return script.pop(0)

        monkeypatch.setattr(builtins, "input", fake_input)
        agent.asyncio.run(agent.main())
        return capsys.readouterr().out

    return run


def test_full_conversation(chat):
    out = chat("remember demo on Friday", "what did I ask you to remember?", "exit")
    assert "[using tool: mcp__notes__save_note]" in out
    assert "Saved note #1." in out
    assert "[using tool: mcp__notes__list_notes]" in out
    assert "demo on Friday" in out
    assert "(2 turns, $0.0000)" in out


def test_single_turn_label(chat):
    assert "(1 turn, $0.0000)" in chat("hello", "quit")


def test_blank_lines_are_skipped(chat):
    out = chat("", "   ", "exit")
    assert "Agent:" not in out


def test_ctrl_d_exits_cleanly(chat):
    out = chat()  # no input at all: first read raises EOFError
    assert "Agent ready" in out


def test_exit_stops_before_later_input(chat):
    out = chat("exit", "remember should not be saved")
    assert "Saved note" not in out
