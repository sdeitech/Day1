"""A scripted fake `agents.models.interface.Model` for testing the real
`core.agent.Agent` loop without a live LLM API call.

This sits at the same layer the OpenAI Agents SDK itself talks to a
real provider through, so when a script emits a function-call item,
the SDK's own Runner executes the agent's *real* tool function (our
`_wrap_tool` closures, including the confirm-before-book guardrail) —
this is not a mock of our own code, only of the network call to an
LLM provider.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field

from agents.items import ModelResponse
from agents.models.interface import Model
from agents.usage import Usage
from openai.types.responses import ResponseFunctionToolCall, ResponseOutputMessage
from openai.types.responses.response_output_text import ResponseOutputText


def text_turn(text: str) -> ModelResponse:
    """A scripted turn where the model replies with plain text (no tool call)."""
    return ModelResponse(
        output=[
            ResponseOutputMessage(
                id="msg_fake",
                role="assistant",
                status="completed",
                type="message",
                content=[ResponseOutputText(type="output_text", text=text, annotations=[])],
            )
        ],
        usage=Usage(),
        response_id=None,
    )


def tool_call_turn(tool_name: str, arguments: dict, call_id: str = "call_fake") -> ModelResponse:
    """A scripted turn where the model calls one tool."""
    return ModelResponse(
        output=[
            ResponseFunctionToolCall(
                type="function_call",
                call_id=call_id,
                name=tool_name,
                arguments=json.dumps(arguments),
                id=f"fc_{call_id}",
            )
        ],
        usage=Usage(),
        response_id=None,
    )


@dataclass
class ScriptedModel(Model):
    """Returns each queued `ModelResponse` in order; repeats the last one
    once the script is exhausted, so a test can also assert on bounded
    iteration (max_turns) behavior without the script running out.
    """

    responses: list[ModelResponse] = field(default_factory=list)
    call_count: int = 0

    async def get_response(self, *args, **kwargs) -> ModelResponse:
        self.call_count += 1
        if not self.responses:
            return text_turn("(no more scripted responses)")
        if len(self.responses) == 1:
            return self.responses[0]
        return self.responses.pop(0)

    async def stream_response(self, *args, **kwargs):
        raise NotImplementedError("Streaming is not used by core.agent.Agent")
