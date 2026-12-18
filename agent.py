"""Interactive booking agent = LLM (brain) + tools (body).

Runs fully locally and free with Ollama (no API key needed).

Usage:
    python agent.py --app clinic     # appointment booking for a clinic
    python agent.py --app florist    # flower orders for a florist shop
    python agent.py --app clinic --model llama3.1:8b   # any Ollama model that supports tools

The --app flag is the "runtime environment": it tells the agent which business
it is running in, which decides its instructions and which tools it can use.
"""
import argparse
import json
import re
from datetime import date

import ollama

from db import init_db
from tools import CLINIC_TOOLS, FLORIST_TOOLS, run_tool

DEFAULT_MODEL = "qwen2.5:7b"
MAX_TOOL_ROUNDS = 8  # safety stop so a confused small model can't loop forever

# Tools that change data. These are guarded in code (see BookingAgent._run_guarded).
WRITE_TOOLS = {"book_appointment", "cancel_appointment", "place_order"}
CONFIRM_WORDS = re.compile(r"\b(yes|yeah|yep|confirm(ed)?|go ahead|book it|place it|proceed|ok(ay)?|sure|haan)\b",
                           re.IGNORECASE)

COMMON_RULES = """
How to work:
- Use your tools to get real data (availability, prices, stock). Never invent doctors, slots,
  products, prices or ids. Look things up FIRST (as soon as the user says what they want),
  then ask for any missing personal details.
- Before booking, you need every required detail FROM THE USER. Never make up a name, phone number,
  address, date or time. If anything is missing, ask the user for it, listing all missing items
  in one short message.
- Resolve relative dates ("tomorrow", "next Monday") against today's date and state the exact date back.
- Before the final booking/order call, summarise the details and ask the user to confirm.
  Only call the booking/order tool after the user says yes.
- If a tool returns an error, explain it simply and offer alternatives (for example, other free slots).
- Use exactly the item/doctor the user asked for (e.g. "red roses" means the Red Rose product).
  If unsure which one they mean, ask.
- If the user asks for something this business does not handle, say so politely and steer back.
- Keep replies short and friendly. Today is {today} ({weekday}).
"""

APPS = {
    "clinic": {
        "tools": CLINIC_TOOLS,
        "greeting": "Hello! I'm the CityCare Clinic assistant. I can book, look up or cancel appointments.",
        "system": """You are the appointment assistant for CityCare Clinic.
You help patients book, look up and cancel doctor appointments. Fees are in INR (₹).
Required to book: patient name, phone number, doctor (or specialty, so you can pick one), date and time.
A reason for the visit is optional; ask for it once, but don't insist.
You do not give medical advice. For emergencies, tell the user to call emergency services.""",
    },
    "florist": {
        "tools": FLORIST_TOOLS,
        "greeting": "Hi! Welcome to Bloom & Petal florist. I can help you pick flowers and place an order.",
        "system": """You are the ordering assistant for Bloom & Petal florist shop.
You help customers choose flowers, place orders and check existing orders. Prices are in INR.
Required to order: products and quantities, customer name, phone number, delivery date and full
delivery address. A gift card message is optional; ask for it once.
Recommend products from the catalogue when the customer is unsure (occasion, budget).""",
    },
}


def to_ollama_tools(tools: list) -> list:
    """Convert our tool schemas to the function-calling format Ollama expects."""
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["input_schema"],
            },
        }
        for t in tools
    ]


class BookingAgent:
    def __init__(self, app: str, model: str = DEFAULT_MODEL, verbose: bool = True):
        cfg = APPS[app]
        today = date.today()
        self.model = model
        self.tools = cfg["tools"]
        self.ollama_tools = to_ollama_tools(self.tools)
        self.greeting = cfg["greeting"]
        self.verbose = verbose
        self.tool_events: list = []  # tool calls made during the latest chat() turn
        self.completed: dict = {}  # write-tool calls already done, to block duplicates
        self.pending = None        # (tool_name, args) waiting for the user's "yes"
        system = cfg["system"] + COMMON_RULES.format(today=today.isoformat(), weekday=today.strftime("%A"))
        # Full conversation history, sent to the model on every turn.
        self.messages: list = [{"role": "system", "content": system}]

    # Small models don't always follow the prompt, so actions that change data are
    # controlled by code, not by the model:
    #   1. When the model calls a write tool, nothing is written. The call is saved as
    #      "pending" and the model is told to ask the user to confirm.
    #   2. When the user's next message is a confirmation, the CODE runs the pending
    #      action, so the model can't claim a booking it never made.
    #   3. If the model calls a write tool right after the user said "yes", it runs directly.
#   4. The same booking/order is never placed twice.

    def _execute_write(self, name: str, args: dict) -> tuple[str, bool]:
        key = name + json.dumps(args, sort_keys=True)
        if key in self.completed:
            return json.dumps({"note": "Already done; do not repeat.", "result": self.completed[key]}), False
        output, is_error = run_tool(name, args, self.tools)
        if not is_error:
            self.completed[key] = json.loads(output)
        return output, is_error

    def _run_guarded(self, name: str, args: dict, user_confirmed: bool) -> tuple[str, bool]:
        if name not in WRITE_TOOLS:
            return run_tool(name, args, self.tools)
        if user_confirmed:  # user just said "yes" to the summary the model showed
            return self._execute_write(name, args)
        key = name + json.dumps(args, sort_keys=True)
        if key in self.completed:
            return json.dumps({"note": "Already done; do not repeat.", "result": self.completed[key]}), False
        self.pending = (name, args)
        return json.dumps({
            "status": "NOT DONE YET - waiting for user confirmation",
            "instruction": "Show the user these details and ask them to reply 'yes' to confirm. "
                           "The system will complete it automatically after they confirm.",
            "details": args,
        }), False

    def _log(self, name: str, args: dict, output: str, is_error: bool) -> None:
        # Kept per turn so the web UI can show which tools ran.
        self.tool_events.append({"tool": name, "args": args, "result": json.loads(output), "error": is_error})
        if self.verbose:
            print(f"  [tool] {name}({json.dumps(args)})")
            print(f"         -> {'ERROR ' if is_error else ''}{output[:300]}")

    def chat(self, user_text: str) -> str:
        """Send one user message, run the tool loop until the model replies with text."""
        self.tool_events = []
        self.messages.append({"role": "user", "content": user_text})

        pending, self.pending = self.pending, None
        user_confirmed = bool(CONFIRM_WORDS.search(user_text))
        if pending and user_confirmed:
            # The user confirmed: run the saved action in code and record it in the history
            # as a tool call + result, so the model just reports the real outcome.
            name, args = pending
            output, is_error = self._execute_write(name, args)
            self._log(name, args, output, is_error)
            self.messages.append({"role": "assistant", "content": "",
                                  "tool_calls": [{"function": {"name": name, "arguments": args}}]})
            self.messages.append({"role": "tool", "content": output, "tool_name": name})

        for _ in range(MAX_TOOL_ROUNDS):
            response = ollama.chat(
                model=self.model,
                messages=self.messages,
                tools=self.ollama_tools,
                options={"temperature": 0.2, "num_ctx": 8192},  # room for long chats
                keep_alive="30m",  # keep the model in memory between messages (reloading is slow)
            )
            msg = response.message
            self.messages.append(msg)  # keep the assistant turn (text and/or tool calls)

            if not msg.tool_calls:
                return (msg.content or "").strip()

            # The model asked for tools: run each one and send the results back.
            for call in msg.tool_calls:
                name, args = call.function.name, dict(call.function.arguments or {})
                output, is_error = self._run_guarded(name, args, user_confirmed)
                self._log(name, args, output, is_error)
                self.messages.append({"role": "tool", "content": output, "tool_name": name})

        return "Sorry, I got stuck working that out. Could you rephrase or give me the details again?"


def main():
    parser = argparse.ArgumentParser(description="Interactive clinic / florist booking agent (Ollama)")
    parser.add_argument("--app", choices=APPS.keys(), required=True,
                        help="Runtime environment the agent is deployed in")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Ollama model with tool support")
    parser.add_argument("--quiet", action="store_true", help="Hide tool calls")
    args = parser.parse_args()

    init_db()
    agent = BookingAgent(args.app, model=args.model, verbose=not args.quiet)
    print(f"\nAgent: {agent.greeting}\n(model: {args.model}; type 'exit' to quit)\n")

    while True:
        try:
            user_text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not user_text:
            continue
        if user_text.lower() in {"exit", "quit"}:
            break
        history_len = len(agent.messages)
        try:
            reply = agent.chat(user_text)
        except ollama.ResponseError as e:
            del agent.messages[history_len:]  # roll back the unfinished turn
            if e.status_code == 404:
                print(f"\n[error] Model '{args.model}' not found. Run: ollama pull {args.model}")
                break
            print(f"\n[error] Ollama error: {e.error}")
            continue
        except ConnectionError:
            print("\n[error] Can't reach Ollama. Start it with: ollama serve")
            break
        print(f"\nAgent: {reply}\n")


if __name__ == "__main__":
    main()
