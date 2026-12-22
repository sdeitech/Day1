"""Terminal chat interface.

    python -m booking_agent --runtime clinic
    python -m booking_agent --runtime florist
"""

from __future__ import annotations

import argparse
import json
import os

import openai
from dotenv import load_dotenv

from .agent import BookingAgent


def ask_human(tool: str, args: dict) -> bool:
    print(f"\n  [confirm] The agent wants to run {tool}:")
    for k, v in args.items():
        print(f"     {k}: {json.dumps(v) if not isinstance(v, str) else v}")
    return input("  Proceed? [y/N] ").strip().lower() in {"y", "yes"}


def main() -> None:
    load_dotenv()  # reads OPENAI_API_KEY / OPENAI_MODEL from .env
    parser = argparse.ArgumentParser(description="Clinic / florist booking agent")
    parser.add_argument("--runtime", choices=["clinic", "florist"], required=True,
                        help="Which business this agent is deployed for")
    parser.add_argument("--model", help="OpenAI model (default: OPENAI_MODEL or gpt-4.1-mini)")
    args = parser.parse_args()

    key = os.environ.get("OPENAI_API_KEY", "")
    if not key or key.startswith("sk-your"):
        print("OPENAI_API_KEY is not set. Put your key in the .env file and try again.")
        return

    agent = BookingAgent(args.runtime, confirm=ask_human, model=args.model)
    print(f"{args.runtime.title()} booking agent ({agent.model}). Type 'quit' to exit.\n")
    while True:
        try:
            text = input("you> ")
        except (EOFError, KeyboardInterrupt):
            break
        if text.strip().lower() in {"quit", "exit"}:
            break
        try:
            print(f"agent> {agent.chat(text)}\n")
        except openai.AuthenticationError:
            print("agent> The OpenAI key was rejected. Check OPENAI_API_KEY in .env.")
            break
        except openai.NotFoundError:
            print(f"agent> Model '{agent.model}' was not found. Set OPENAI_MODEL in .env.")
            break
        except openai.RateLimitError:
            print("agent> Rate limit or quota exceeded. Wait a moment or check your OpenAI billing.\n")
        except openai.APIStatusError as e:
            print(f"agent> API error {e.status_code}. Please try again.\n")
        except openai.APIConnectionError:
            print("agent> Could not reach the API. Check your network connection.\n")


if __name__ == "__main__":
    main()
