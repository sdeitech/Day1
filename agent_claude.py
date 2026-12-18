"""Interactive booking agent = LLM (brain) + tools (body).

Usage:
    python agent.py --app clinic     # appointment booking for a clinic
    python agent.py --app florist    # flower orders for a florist shop

The --app flag is the "runtime environment": it tells the agent which business
it is running in, which decides its instructions and which tools it can use.
"""
import argparse
import json
from datetime import date

import anthropic

from db import init_db
from tools import CLINIC_TOOLS, FLORIST_TOOLS, run_tool

MODEL = "claude-opus-5-5"

COMMON_RULES = """
How to work:
- Use your tools to get real data (availability, prices, stock). Never invent doctors, slots,
  products, prices or ids.
- Before booking, you need every required detail. If anything is missing or unclear,
  ask the user for it. Ask for the missing pieces together in one short message, not one at a time.
- Resolve relative dates ("tomorrow", "next Monday") against today's date and state the exact date back.
- Before the final booking/order call, summarise the details and get a clear "yes" from the user.
- If a tool returns an error, explain it simply and offer alternatives (for example, other free slots).
- If the user asks for something this business does not handle, say so politely and steer back.
- Keep replies short and friendly. Today is {today} ({weekday}).
"""

APPS = {
    "clinic": {
        "tools": CLINIC_TOOLS,
        "greeting": "Hello! I'm the CityCare Clinic assistant. I can book, look up or cancel appointments.",
        "system": """You are the appointment assistant for CityCare Clinic.
You help patients book, look up and cancel doctor appointments.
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


class BookingAgent:
    def __init__(self, app: str, verbose: bool = True):
        cfg = APPS[app]
        today = date.today()
        self.tools = cfg["tools"]
        self.greeting = cfg["greeting"]
        self.system = cfg["system"] + COMMON_RULES.format(
            today=today.isoformat(), weekday=today.strftime("%A")
        )
        self.messages: list = []  # full conversation history, sent on every turn
        self.verbose = verbose
        self.client = anthropic.Anthropic()

    def _call_model(self):
        return self.client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=self.system,
            tools=self.tools,
            messages=self.messages,
            thinking={"type": "adaptive"},
            output_config={"effort": "low"},  # chat-style turns; raise to "medium" for harder flows
            # If a safety classifier declines, retry the turn on a fallback model automatically.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )

    def chat(self, user_text: str) -> str:
        """Send one user message, run the tool loop until Claude replies with text."""
        self.messages.append({"role": "user", "content": user_text})

        while True:
            response = self._call_model()
            # Append the whole content (thinking + text + tool_use blocks), not just the text.
            self.messages.append({"role": "assistant", "content": response.content})

            if response.stop_reason == "pause_turn":
                continue

            if response.stop_reason == "tool_use":
                results = []
                for block in response.content:
                    if block.type != "tool_use":
                        continue
                    output, is_error = run_tool(block.name, block.input, self.tools)
                    if self.verbose:
                        print(f"  [tool] {block.name}({json.dumps(block.input)})")
                        print(f"         -> {'ERROR ' if is_error else ''}{output[:300]}")
                    results.append({
                        "type": "tool_result",
                        "tool_use_id": block.id,
                        "content": output,
                        "is_error": is_error,
                    })
                # All results for this turn go back in ONE user message.
                self.messages.append({"role": "user", "content": results})
                continue

            text = "".join(b.text for b in response.content if b.type == "text").strip()
            if response.stop_reason == "refusal":
                return text or "Sorry, I can't help with that request."
            if response.stop_reason == "max_tokens":
                return (text + "\n[reply was cut off]").strip()
            return text  # end_turn


def main():
    parser = argparse.ArgumentParser(description="Interactive clinic / florist booking agent")
    parser.add_argument("--app", choices=APPS.keys(), required=True,
                        help="Runtime environment the agent is deployed in")
    parser.add_argument("--quiet", action="store_true", help="Hide tool calls")
    args = parser.parse_args()

    init_db()
    agent = BookingAgent(args.app, verbose=not args.quiet)
    print(f"\nAgent: {agent.greeting}\n(type 'exit' to quit)\n")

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
        except anthropic.AuthenticationError:
            print("\n[error] No valid Anthropic credentials. Set ANTHROPIC_API_KEY and retry.")
            break
        except anthropic.RateLimitError:
            print("\n[error] Rate limited. Wait a moment and try again.")
            del agent.messages[history_len:]  # roll back the unfinished turn
            continue
        except anthropic.APIStatusError as e:
            print(f"\n[error] API error {e.status_code}: {e.message}")
            break
        except anthropic.APIConnectionError:
            print("\n[error] Could not reach the Anthropic API. Check your network.")
            break
        print(f"\nAgent: {reply}\n")


if __name__ == "__main__":
    main()
