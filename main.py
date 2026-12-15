"""Interactive chat with the booking agent.

    python main.py                    # runtime from .env (APP_RUNTIME), default auto
    python main.py --runtime clinic   # behave as the clinic's software
    python main.py --runtime florist  # behave as the florist's software
"""
import argparse
import os
import sys
import uuid

from dotenv import load_dotenv

load_dotenv()

from agents import Runner, SQLiteSession  # noqa: E402

from booking_agent.agent_setup import MODEL, build_agent  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Clinic / Florist booking agent")
    parser.add_argument("--runtime", default=os.getenv("APP_RUNTIME", "auto"),
                        choices=["clinic", "florist", "auto"])
    args = parser.parse_args()

    if not os.getenv("OPENAI_API_KEY") and not MODEL.startswith("litellm/"):
        sys.exit("OPENAI_API_KEY is not set. Copy .env.example to .env and add your key.")

    agent = build_agent(args.runtime)
    session = SQLiteSession(f"chat-{uuid.uuid4().hex[:8]}")  # in-memory conversation memory
    print(f"Booking agent | runtime={args.runtime} | model={MODEL}")
    print("Type your request. 'exit' to quit.\n")

    while True:
        try:
            user = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            break
        if user.lower() in {"exit", "quit"}:
            break
        if not user:
            continue
        result = Runner.run_sync(agent, user, session=session)
        # After a handoff, keep talking to the specialist that took over.
        agent = result.last_agent
        print(f"\n{agent.name}: {result.final_output}\n")


if __name__ == "__main__":
    main()
