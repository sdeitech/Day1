"""Interactive terminal chat with the clinic + Flourish agent.

    python main.py                 # chat
    python main.py --quiet         # hide tool calls and reasoning
    python main.py --demo          # run the dermatologist + flowers example once
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from datetime import datetime
from pathlib import Path

from agent import (AgentEvents, ApprovalDecision, ApprovalRequest, ClinicFlowerAgent, build_services,
                   get_settings)

DEMO_PROMPT = ("I want to book a dermatologist appointment tomorrow and also send flowers to my friend "
               "for her birthday.")

DIM, BOLD, CYAN, YELLOW, GREEN, RED, RESET = "\033[2m", "\033[1m", "\033[36m", "\033[33m", "\033[32m", "\033[31m", "\033[0m"


def _short(text: str, limit: int = 160) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def console_approver(request: ApprovalRequest) -> ApprovalDecision:
    print(f"\n{YELLOW}{BOLD}Approval needed{RESET} {YELLOW}[{request.tool_name}]{RESET}")
    print(f"  {request.summary}")
    cart = request.context.get("cart")
    if cart:
        for line in cart["lines"]:
            extras = ", ".join(a["name"] for a in line["add_ons"])
            print(f"  - {line['quantity']} x {line['name']} ({line['size']}) "
                  f"₹{line['line_total_inr']}" + (f" + {extras}" if extras else ""))
        print(f"  Subtotal ₹{cart['subtotal_inr']} (delivery fee added for the chosen slot)")
    while True:
        answer = input(f"{YELLOW}Approve? [y/n, or type a note to decline with feedback]: {RESET}").strip()
        if answer.lower() in {"y", "yes"}:
            return ApprovalDecision(True)
        if answer.lower() in {"n", "no", ""}:
            return ApprovalDecision(False)
        return ApprovalDecision(False, note=answer)


def make_events(verbose: bool) -> AgentEvents:
    if not verbose:
        return AgentEvents()
    return AgentEvents(
        on_thinking=lambda t: print(f"{DIM}  · thinking: {_short(t, 220)}{RESET}"),
        on_tool_call=lambda n, a: print(f"{CYAN}  → {n}({_short(json.dumps(a, ensure_ascii=False), 140)}){RESET}"),
        on_tool_result=lambda n, o: print(
            f"{RED if o.is_error else GREEN}  ← {n}: {_short(o.content, 140)}"
            f"{' (attempts: %d)' % o.attempts if o.attempts > 1 else ''}{RESET}"),
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--quiet", action="store_true", help="hide tool calls and reasoning")
    parser.add_argument("--demo", action="store_true", help="run the sample multi-task request first")
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(level=logging.DEBUG if args.debug else logging.WARNING,
                        format="%(levelname)s %(name)s: %(message)s")
    try:
        from dotenv import load_dotenv  # optional
        load_dotenv()
    except ImportError:
        pass

    settings = get_settings()
    services = build_services(settings)
    try:
        import anthropic
    except ImportError:
        print("The 'anthropic' package is missing. Run: pip install -r requirements.txt")
        return 1
    agent = ClinicFlowerAgent(settings, services, console_approver, events=make_events(not args.quiet))

    print(f"{BOLD}Clinic & Flourish assistant{RESET} ({settings.model}, mock providers). "
          "Commands: /reset /prefs /usage /save /quit")
    pending = [DEMO_PROMPT] if args.demo else []

    while True:
        if pending:
            user = pending.pop(0)
            print(f"\n{BOLD}you>{RESET} {user}")
        else:
            try:
                user = input(f"\n{BOLD}you>{RESET} ").strip()
            except (EOFError, KeyboardInterrupt):
                print()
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
        if user == "/save":
            out = Path(settings.state_dir) / f"transcript-{datetime.now():%Y%m%d-%H%M%S}.json"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(agent.export_transcript(), indent=2, default=str), encoding="utf-8")
            print(f"Saved {out}")
            continue

        try:
            result = agent.chat(user)
        except anthropic.AuthenticationError:
            print(f"{RED}Not authenticated. Run `ant auth login` or set ANTHROPIC_API_KEY.{RESET}")
            return 1
        except anthropic.BadRequestError as exc:
            print(f"{RED}Request rejected by the API: {exc.message}{RESET}")
            continue
        except anthropic.RateLimitError:
            print(f"{RED}Still rate limited after retries. Try again in a minute.{RESET}")
            continue
        except anthropic.APIStatusError as exc:
            print(f"{RED}API error {exc.status_code}: {exc.message}{RESET}")
            continue
        except anthropic.APIConnectionError:
            print(f"{RED}Network error reaching the Claude API.{RESET}")
            continue

        print(f"\n{BOLD}assistant>{RESET} {result.text}")


if __name__ == "__main__":
    sys.exit(main())
