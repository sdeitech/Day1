"""Chat with the agent in the terminal:  python main.py"""

import asyncio
import uuid

from agent.graph import ask, build_graph


async def main() -> None:
    graph = build_graph()
    thread = str(uuid.uuid4())
    print("General agent ready. Try booking an appointment or ordering flowers. Ctrl+C to quit.\n")
    while True:
        try:
            text = (await asyncio.to_thread(input, "You: ")).strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return
        if not text:
            continue
        out = await ask(graph, thread, text)
        for s in out["steps"]:
            print(("   -> " if s["kind"] == "call" else "   <- ") + s["text"])
        print(f"[{out['domain']}] Agent: {out['reply']}\n")


if __name__ == "__main__":
    asyncio.run(main())
