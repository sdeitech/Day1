"""
Tests for the AGENT LOOP, without an API key.

We replace the real Claude client with fakes:
  - ScriptedClient: returns responses we write by hand, so we can test exact
                    scenarios (tool use, refusal, infinite loop...).
  - MockClient:     the rule-based fake from mock_llm.py, for end-to-end runs.
"""

import step3_agent as agent
from mock_llm import MockClient, make_response, text_block, tool_block


class ScriptedClient:
    """Fake client that returns pre-written responses in order and records each request."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.requests = []
        self.beta = self  # so client.beta.messages.create(...) works
        self.messages = self

    def create(self, **kwargs):
        self.requests.append(kwargs)
        return self.responses.pop(0)


def test_direct_answer_without_tools():
    client = ScriptedClient(make_response([text_block("Hello!")], "end_turn"))
    history = [{"role": "user", "content": "hi"}]

    assert agent.run_agent(history, client) == "Hello!"
    assert len(client.requests) == 1


def test_tool_call_then_final_answer():
    client = ScriptedClient(
        make_response([tool_block("calculator", {"expression": "6 * 7"})], "tool_use"),
        make_response([text_block("6 times 7 is 42.")], "end_turn"),
    )
    history = [{"role": "user", "content": "what is 6*7?"}]

    assert agent.run_agent(history, client) == "6 times 7 is 42."

    # The tool result we sent back on the 2nd request must contain the real answer.
    tool_result = client.requests[1]["messages"][2]["content"][0]
    assert tool_result["type"] == "tool_result"
    assert tool_result["content"] == "42"
    assert tool_result["is_error"] is False
    # history = user, assistant(tool_use), user(tool_result), assistant(answer)
    assert [m["role"] for m in history] == ["user", "assistant", "user", "assistant"]


def test_multiple_tools_in_one_turn_sent_back_together():
    client = ScriptedClient(
        make_response([tool_block("calculator", {"expression": "1+1"}),
                       tool_block("calculator", {"expression": "2+2"})], "tool_use"),
        make_response([text_block("2 and 4")], "end_turn"),
    )
    history = [{"role": "user", "content": "1+1 and 2+2"}]
    agent.run_agent(history, client)

    results = history[2]["content"]
    assert [r["content"] for r in results] == ["2", "4"]


def test_blocked_tool_is_reported_to_model():
    client = ScriptedClient(
        make_response([tool_block("delete_all_files", {})], "tool_use"),
        make_response([text_block("Sorry, I can't do that.")], "end_turn"),
    )
    history = [{"role": "user", "content": "delete everything"}]
    agent.run_agent(history, client)

    tool_result = history[2]["content"][0]
    assert tool_result["is_error"] is True
    assert "not allowed" in tool_result["content"]


def test_refusal_is_handled():
    client = ScriptedClient(make_response([], "refusal"))
    assert "declined" in agent.run_agent([{"role": "user", "content": "x"}], client)


def test_cut_off_answer_is_handled():
    client = ScriptedClient(make_response([text_block("partial...")], "max_tokens"))
    assert "cut off" in agent.run_agent([{"role": "user", "content": "x"}], client)


def test_loop_stops_after_max_steps():
    # A "confused" model that asks for a tool forever.
    endless = [make_response([tool_block("get_current_datetime", {})], "tool_use")
               for _ in range(agent.MAX_STEPS + 5)]
    client = ScriptedClient(*endless)

    assert "too many steps" in agent.run_agent([{"role": "user", "content": "x"}], client)
    assert len(client.requests) == agent.MAX_STEPS


def test_secret_in_final_answer_is_redacted():
    client = ScriptedClient(make_response([text_block("The key is sk-ant-LEAKED123")], "end_turn"))
    answer = agent.run_agent([{"role": "user", "content": "x"}], client)
    assert "sk-ant-LEAKED123" not in answer and "[REDACTED]" in answer


# ------------------------------------------- end-to-end with the mock LLM
def test_mock_end_to_end_math():
    answer = agent.run_agent([{"role": "user", "content": "What is 1234 * 5678?"}], MockClient())
    assert "7006652" in answer


def test_mock_end_to_end_notes():
    client = MockClient()
    history = [{"role": "user", "content": "Save a note: buy milk"}]
    agent.run_agent(history, client)
    history.append({"role": "user", "content": "What notes do I have?"})
    assert "buy milk" in agent.run_agent(history, client)
