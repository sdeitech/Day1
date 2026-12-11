"""Console entry point: pick a booking context and chat with the agent."""

import anthropic

from agent import BookingAgent
from config import load_settings
from contexts import AVAILABLE

EXIT_WORDS = {"exit", "quit", "bye"}


def choose_context():
    print("\nWhat would you like to book?")
    for key, (label, _) in AVAILABLE.items():
        print(f"  {key}. {label}")
    while True:
        choice = input("Choose an option: ").strip()
        if choice in AVAILABLE:
            return AVAILABLE[choice][1]()
        print(f"Please enter one of: {', '.join(AVAILABLE)}")


def confirm(tool_name: str, args: dict) -> bool:
    print(f"\n--- Please confirm: {tool_name.replace('_', ' ')} ---")
    for key, value in args.items():
        if value not in ("", None):
            print(f"  {key.replace('_', ' ').title()}: {value}")
    return input("Proceed? (y/n): ").strip().lower() in {"y", "yes"}


def main() -> None:
    settings = load_settings()
    context = choose_context()
    show_tool_call = (lambda name, args: print(f"  [tool] {name}({args})")) if settings.show_tool_calls else None
    agent = BookingAgent(settings, context, confirm=confirm, on_tool_call=show_tool_call)

    print(f"\n=== {context.title} ===")
    print("Type 'exit' to quit.\n")
    print(f"Agent: {context.greeting}")

    while True:
        try:
            user_text = input("\nYou: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            break
        if not user_text:
            continue
        if user_text.lower() in EXIT_WORDS:
            break

        try:
            reply = agent.send(user_text)
        except anthropic.AuthenticationError:
            print("Agent: The API key was rejected. Check ANTHROPIC_API_KEY in your .env file.")
            break
        except anthropic.RateLimitError:
            print("Agent: I'm being rate limited right now. Please try again in a moment.")
            continue
        except anthropic.APIConnectionError:
            print("Agent: I couldn't reach the Claude API. Check your internet connection.")
            continue
        except anthropic.APIStatusError as e:
            print(f"Agent: The API returned an error ({e.status_code}): {e.message}")
            continue
        print(f"\nAgent: {reply}")

    print("Goodbye!")


if __name__ == "__main__":
    main()
