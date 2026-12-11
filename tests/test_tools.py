"""Unit tests for the agent's tools (plain Python functions)."""

import re

import pytest

import step3_agent as agent


@pytest.mark.parametrize("expression, expected", [
    ("2 + 3", "5"),
    ("1234 * 5678 + 99", "7006751"),
    ("(10 - 4) / 3", "2.0"),
    ("-5 + 2", "-3"),
    ("2 ** 10", "1024"),
    ("17 % 5", "2"),
])
def test_calculator(expression, expected):
    assert agent.calculator(expression) == expected


@pytest.mark.parametrize("dangerous", [
    "__import__('os').system('dir')",
    "open('secret.txt').read()",
    "abc",
])
def test_calculator_rejects_code(dangerous):
    with pytest.raises(Exception):
        agent.calculator(dangerous)


def test_datetime_format():
    # e.g. "Friday, 11 December 2026, 13:11"
    assert re.fullmatch(r"\w+, \d{2} \w+ \d{4}, \d{2}:\d{2}", agent.get_current_datetime())


def test_notes_start_empty():
    assert agent.read_notes() == "No notes saved yet."


def test_save_then_read_notes():
    agent.save_note("buy milk")
    agent.save_note("call mom")
    assert agent.read_notes() == "buy milk\ncall mom\n"


def test_run_tool_reports_errors_instead_of_crashing():
    result, is_error = agent.run_tool("calculator", {"expression": "1/0"})
    assert is_error and "division by zero" in result


def test_run_tool_applies_guardrail():
    result, is_error = agent.run_tool("save_note", {"text": "api_key=sk-ant-123"})
    assert is_error and "Blocked by guardrail" in result
    assert agent.read_notes() == "No notes saved yet."  # nothing was written
