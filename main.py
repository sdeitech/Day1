"""Interactive CLI for the Clinic + Shop booking agent.

    python main.py           # chat
    python main.py --graph   # print the graph as Mermaid
"""
import json
import sys
import uuid

from dotenv import load_dotenv

load_dotenv()

from langchain_core.messages import AIMessage, HumanMessage  # noqa: E402
from langgraph.types import Command  # noqa: E402

from agent.graph import _text, build_graph  # noqa: E402


def pending_interrupts(graph, config):
    return [i for t in graph.get_state(config).tasks for i in t.interrupts]


def ask_approval(payload: dict) -> dict:
    print("\n⚠️  Approval needed:")
    for a in payload["actions"]:
        print(f"   • {a['tool']}\n     {json.dumps(a['args'], indent=2, ensure_ascii=False).replace(chr(10), chr(10) + '     ')}")
    ans = input("Approve? [y/N or type a change]: ").strip()
    if ans.lower() in {"y", "yes"}:
        return {"approved": True}
    return {"approved": False, "feedback": "" if ans.lower() in {"", "n", "no"} else ans}


def main():
    graph = build_graph()
    if "--graph" in sys.argv:
        print(graph.get_graph().draw_mermaid())
        return

    config = {"configurable": {"thread_id": str(uuid.uuid4())}}
    print("🏥🛒 Clinic & Shop Assistant — book doctor appointments or order products. Type 'quit' to exit.\n")

    while True:
        user = input("You: ").strip()
        if user.lower() in {"quit", "exit", "q"}:
            break
        if not user:
            continue

        inp = {"messages": [HumanMessage(user)]}
        while True:
            result = graph.invoke(inp, config)
            interrupts = pending_interrupts(graph, config)
            if not interrupts:
                break
            inp = Command(resume=ask_approval(interrupts[0].value))

        last = result["messages"][-1]
        if isinstance(last, AIMessage):
            tag = f"blocked: {result['blocked']}" if result.get("blocked") else result.get("domain")
            print(f"\nAssistant [{tag}]: {_text(last)}\n")


if __name__ == "__main__":
    main()
