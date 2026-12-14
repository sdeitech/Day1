"""
Study Planner Agent  -  open-source version (LangGraph + Ollama).

Same problem and same tools as the Claude version, but:
  * the brain is a free open-source model running on YOUR computer (Ollama)
  * the agent loop is drawn explicitly as a LangGraph graph

THE GRAPH
                 +-----------------------------+
                 v                             |
   START --> [ agent ] --has tool calls?--> [ tools ]
                 |
                 +--no tool calls--> END

  agent : asks the model what to do next
  tools : runs the Python tool(s) the model asked for
  The edge "tools -> agent" is the LOOP.

Run:  python agent.py
"""

import os
from datetime import date, timedelta

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_ollama import ChatOllama
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode, tools_condition

from tools import ALL_TOOLS

# llama3.2 (3B) handled the tools correctly in testing; qwen2.5:1.5b often skipped them.
# Change the model with:  $env:OLLAMA_MODEL = "qwen2.5:1.5b"
MODEL = os.getenv("OLLAMA_MODEL", "llama3.2")

def _calendar() -> str:
    """Small models are bad at date maths, so give them the next 2 weeks as a table."""
    today_ = date.today()
    days = [today_ + timedelta(days=i) for i in range(14)]
    return "\n".join(f"  {d.strftime('%A')} {d.isoformat()}" + (" (today)" if i == 0 else "")
                     for i, d in enumerate(days))


SYSTEM_PROMPT = f"""You are a friendly Study Planner agent for a student.
Dates for the next two weeks (use this table, never calculate dates yourself):
{_calendar()}
"Friday" means the next Friday AFTER today in the table.

Rules - you MUST call tools, never pretend:
- User mentions something to study or submit -> call add_task. Infer priority from urgency.
- User asks for a plan or what is left -> FIRST call list_tasks, then answer from its result.
- User says they finished something -> call complete_task with the task id.
- Plans: short day-by-day schedule, earliest deadline and highest priority first,
  max 4 study hours per day, skip tasks that are done.
- Keep answers short."""

# 1) The brain: a local model that knows which tools exist.
llm = ChatOllama(model=MODEL, temperature=0).bind_tools(ALL_TOOLS)


# 2) Node "agent": call the model with the conversation so far.
def agent_node(state: MessagesState) -> dict:
    messages = [SystemMessage(SYSTEM_PROMPT)] + state["messages"]
    return {"messages": [llm.invoke(messages)]}


# 3) Build the graph.
graph = StateGraph(MessagesState)
graph.add_node("agent", agent_node)
graph.add_node("tools", ToolNode(ALL_TOOLS))       # runs whatever tools were requested
graph.add_edge(START, "agent")
graph.add_conditional_edges("agent", tools_condition)  # tool calls -> "tools", else -> END
graph.add_edge("tools", "agent")                    # the loop

# 4) Memory: the checkpointer remembers the conversation for each thread_id.
app = graph.compile(checkpointer=MemorySaver())


def main() -> None:
    print(f"Study Planner Agent - open source ({MODEL} via Ollama)  (type 'exit' to quit)\n")
    config = {"configurable": {"thread_id": "student-1"}, "recursion_limit": 25}

    while True:
        user = input("You: ").strip()
        if user.lower() in {"exit", "quit"}:
            break
        if not user:
            continue

        try:
            run_turn(user, config)
        except Exception as e:  # show a short, helpful message instead of a long traceback
            print(f"   [error] {friendly_error(e)}\n")


def chat(user: str, thread_id: str = "student-1") -> list[dict]:
    """Send one message through the graph. Returns every step as a small dict:
    {"type": "tool", "name", "args"} / {"type": "result", "text"} / {"type": "answer", "text"}
    The terminal (below) and the web UI (web.py) both use this."""
    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": 25}
    events = []
    # stream_mode="updates" gives us each node's output as it happens.
    for update in app.stream({"messages": [HumanMessage(user)]}, config, stream_mode="updates"):
        for node, output in update.items():
            for msg in output["messages"]:
                if isinstance(msg, AIMessage) and msg.tool_calls:
                    for call in msg.tool_calls:
                        events.append({"type": "tool", "name": call["name"], "args": call["args"]})
                elif isinstance(msg, ToolMessage):
                    events.append({"type": "result", "text": str(msg.content)})
                elif isinstance(msg, AIMessage) and msg.content:
                    events.append({"type": "answer", "text": msg.content})
    return events


def friendly_error(e: Exception) -> str:
    msg = str(e)
    if "not found" in msg:
        return f"Model '{MODEL}' isn't downloaded yet. Run: ollama pull {MODEL}"
    if "connect" in msg.lower() or "refused" in msg.lower():
        return "Can't reach Ollama. Open the Ollama app or run: ollama serve"
    return msg


def run_turn(user: str, config: dict) -> None:
    """Terminal version: print each step."""
    events = chat(user, config["configurable"]["thread_id"])
    for ev in events:
        if ev["type"] == "tool":
            print(f"   [tool] {ev['name']} {ev['args']}")
        elif ev["type"] == "result":
            print(f"          -> {ev['text'][:120]}")
        else:
            print(f"Agent: {ev['text']}")
    print(f"   [done: {sum(e['type'] == 'tool' for e in events)} tool calls]\n")


if __name__ == "__main__":
    main()
