"""Clinic booking agent: chat in the terminal to book, find, move or cancel appointments.

Usage:
    python booking_agent.py

Runs on the Claude Agent SDK, which uses the local `claude` CLI login.
The model only talks and picks tools. All booking rules live in store.py.
"""
import asyncio
import json
from datetime import datetime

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

import store


def _ok(data) -> dict:
    return {"content": [{"type": "text", "text": json.dumps(data)}]}


def _err(e: Exception) -> dict:
    return {"content": [{"type": "text", "text": f"Error: {e}"}], "is_error": True}


def _run(fn, *args):
    """Call a store function and turn rule violations into tool errors."""
    try:
        return _ok(fn(*args))
    except store.BookingError as e:
        return _err(e)


def _schema(props: dict, required: list[str] | None = None) -> dict:
    return {
        "type": "object",
        "properties": {k: {"type": "string", "description": v} for k, v in props.items()},
        "required": required if required is not None else list(props),
    }


DATE = "Date as YYYY-MM-DD"
SLOT = "Start time as HH:MM, e.g. 10:30"


@tool("list_doctors", "List the clinic's doctors with id and specialty.", _schema({}))
async def list_doctors(args):
    return _ok(store.list_doctors())


@tool("free_slots", "List free 30-minute slots for one doctor on one date.",
      _schema({"doctor_id": "Doctor id, e.g. D1", "date": DATE}))
async def free_slots(args):
    return _run(store.free_slots, args["doctor_id"], args["date"])


@tool("book", "Book an appointment. Only call after the user has confirmed every detail.",
      _schema({"doctor_id": "Doctor id", "date": DATE, "time": SLOT,
               "patient_name": "Patient full name", "phone": "Patient phone number"}))
async def book(args):
    return _run(store.book, args["doctor_id"], args["date"], args["time"],
                args["patient_name"], args["phone"])


@tool("find_bookings", "Find a patient's bookings by phone number.",
      _schema({"phone": "Patient phone number"}))
async def find_bookings(args):
    return _run(store.find_bookings, args["phone"])


@tool("cancel", "Cancel a booking. Only call after the user has confirmed.",
      _schema({"booking_id": "Booking id, e.g. 3F9A1C"}))
async def cancel(args):
    return _run(store.cancel, args["booking_id"])


@tool("reschedule", "Move a booking to a new date and time with the same doctor. "
      "Only call after the user has confirmed.",
      _schema({"booking_id": "Booking id", "date": DATE, "time": SLOT}))
async def reschedule(args):
    return _run(store.reschedule, args["booking_id"], args["date"], args["time"])


TOOLS = [list_doctors, free_slots, book, find_bookings, cancel, reschedule]
SERVER = "clinic"
TOOL_NAMES = [f"mcp__{SERVER}__{t.name}" for t in TOOLS]


def system_prompt() -> str:
    now = datetime.now()
    return f"""You are the front desk assistant for a small clinic. Today is {now:%A %Y-%m-%d}, time {now:%H:%M}.
You help patients book, find, reschedule and cancel appointments. Nothing else.

Rules:
- Use the tools for every fact about doctors, slots and bookings. Never guess availability.
- Turn relative dates ("tomorrow", "next Monday") into YYYY-MM-DD yourself using today's date.
- Before book, cancel or reschedule, repeat the details back in one line and wait for a clear yes.
- To find an existing booking, ask for the phone number used when booking.
- If a tool returns an error, explain it simply and offer the nearest alternatives.
- Do not give medical advice. For emergencies tell them to call local emergency services.
- Keep replies short and friendly. Show times as HH:MM."""


async def chat() -> None:
    options = ClaudeAgentOptions(
        system_prompt=system_prompt(),
        model="opus",
        mcp_servers={SERVER: create_sdk_mcp_server(SERVER, tools=TOOLS)},
        tools=[],  # no built-in tools (files, shell, web): only the clinic tools
        allowed_tools=TOOL_NAMES,
        max_turns=15,
    )
    print("Clinic booking assistant. Type 'quit' to exit.\n")
    async with ClaudeSDKClient(options=options) as client:
        while True:
            try:
                user = input("you> ").strip()
            except (EOFError, KeyboardInterrupt):
                break
            if not user:
                continue
            if user.lower() in {"quit", "exit"}:
                break
            await client.query(user)
            async for msg in client.receive_response():
                if isinstance(msg, AssistantMessage):
                    for block in msg.content:
                        if isinstance(block, ToolUseBlock):
                            print(f"  [{block.name.split('__')[-1]} {json.dumps(block.input)}]")
                        elif isinstance(block, TextBlock) and block.text.strip():
                            print(f"agent> {block.text.strip()}")
                elif isinstance(msg, ResultMessage) and msg.is_error:
                    print(f"agent> (something went wrong: {msg.subtype})")
            print()


if __name__ == "__main__":
    asyncio.run(chat())
