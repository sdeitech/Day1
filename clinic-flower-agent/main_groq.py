"""Interactive chat on Groq (free API key from https://console.groq.com/keys).

    python main_groq.py            # chat
    python main_groq.py --demo     # start with the dermatologist + flowers example

Put GROQ_API_KEY=... in .env. Optional: GROQ_MODEL (default openai/gpt-oss-120b).
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from agent import build_services, get_settings
from agent.groq_runtime import GroqClinicFlowerAgent
from main import BOLD, DEMO_PROMPT, RED, RESET, console_approver, make_events


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--quiet", action="store_true", help="hide tool calls")
    parser.add_argument("--demo", action="store_true", help="run the sample multi-task request first")
    args = parser.parse_args()

    try:
        from dotenv import load_dotenv
        load_dotenv()
    except ImportError:
        pass
    if not os.getenv("GROQ_API_KEY"):
        print(f"{RED}GROQ_API_KEY is not set. Create a free key at https://console.groq.com/keys "
              f"and add GROQ_API_KEY=... to the .env file.{RESET}")
        return 1

    import groq

    settings = get_settings()
    services = build_services(settings)
    agent = GroqClinicFlowerAgent(settings, services, console_approver, events=make_events(not args.quiet))
    print(f"{BOLD}Clinic & Flourish assistant{RESET} (Groq: {agent.model}, mock providers). "
          "Commands: /reset /prefs /usage /quit")
    pending = [DEMO_PROMPT] if args.demo else []

    while True:
        if pending:
            user = pending.pop(0)
            print(f"\n{BOLD}you>{RESET} {user}")
        else:
            try:
                user = input(f"\n{BOLD}you>{RESET} ").strip()
            except (EOFError, KeyboardInterrupt):
                return 0
        if not user:
            continue
        if user in {"/quit", "/exit"}:
            return 0
        if user == "/reset":
            agent.reset()
            print("Conversation cleared (saved preferences kept).")
            continue
        if user == "/prefs":
            print(json.dumps(services.common.get_user_preferences(settings.user_id), indent=2))
            continue
        if user == "/usage":
            print(json.dumps(agent.total_usage, indent=2))
            continue
        try:
            result = agent.chat(user)
        except groq.AuthenticationError:
            print(f"{RED}Groq rejected the API key. Check GROQ_API_KEY in .env.{RESET}")
            return 1
        except groq.RateLimitError:
            print(f"{RED}Groq free-tier rate limit hit. Wait a minute and try again.{RESET}")
            continue
        except groq.APIStatusError as exc:
            print(f"{RED}Groq API error {exc.status_code}: {exc.message}{RESET}")
            continue
        except groq.APIConnectionError:
            print(f"{RED}Network error reaching Groq.{RESET}")
            continue
        print(f"\n{BOLD}assistant>{RESET} {result.text}")


if __name__ == "__main__":
    sys.exit(main())
