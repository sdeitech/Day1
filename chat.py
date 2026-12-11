"""Shared chat logic used by both the CLI (main.py) and the web UI (app.py)."""
from langgraph.checkpoint.memory import MemorySaver
from agents import clinic, flower
from router import route_message
import guardrails as g

WELCOME = ("Hi! I can help with:\n"
           "  1) Clinic appointments (check slots, book, cancel)\n"
           "  2) Flower orders (browse, order, track, cancel)\n"
           "What would you like to do?")

MENU = {
    "1": ("clinic", "Clinic appointments it is. Would you like to check slots, book, or cancel?"),
    "2": ("flower", "Flower orders it is. Would you like to browse, order, track, or cancel?"),
}

def to_text(content) -> str:
    """Gemini can return a list of content blocks; keep only the text parts."""
    if isinstance(content, str):
        return content
    return "".join(
        b if isinstance(b, str) else b.get("text", "")
        for b in content
        if isinstance(b, str) or b.get("type") == "text"
    ).strip()

def tool_calls_this_turn(messages, domain: str) -> list:
    """Tool calls (name, args, result) made since the user's latest message."""
    start = max((i for i, m in enumerate(messages) if m.type == "human"), default=-1) + 1
    turn = messages[start:]
    results = {m.tool_call_id: to_text(m.content) for m in turn if m.type == "tool"}
    return [{"agent": domain, "name": tc["name"], "args": tc["args"],
             "result": results.get(tc["id"], "")}
            for m in turn if m.type == "ai" for tc in m.tool_calls]

class Chat:
    """Holds the agents once and the current domain per session."""

    def __init__(self):
        memory = MemorySaver()
        self.agents = {"clinic": clinic.build(memory), "flower": flower.build(memory)}
        self.current = {}  # session_id -> active domain
        self.limiter = g.RateLimiter()
        self.last_tools = {}  # session_id -> tool calls made during the latest reply

    def reply(self, session_id: str, text: str) -> str:
        self.last_tools[session_id] = []
        text = g.clean(text)
        if not text:
            return "Please type a message."
        if not self.limiter.allow(session_id):
            return "You're sending messages too quickly. Please wait a moment and try again."
        ok, blocked = g.check_input(text)
        if not ok:
            return blocked

        try:
            return self._reply(session_id, text)
        except Exception as e:  # API/quota/network errors shouldn't crash the chat
            print(f"[error] {type(e).__name__}: {e}")
            return "Sorry, something went wrong on my side. Please try again in a moment."

    def _reply(self, session_id: str, text: str) -> str:
        current = self.current.get(session_id)

        # Menu shortcut: "1"/"2" only before a domain is chosen
        if current is None and text in MENU:
            self.current[session_id], msg = MENU[text]
            return msg

        domain = route_message(text, current)
        if domain == "other":
            return WELCOME

        self.current[session_id] = domain
        config = {"configurable": {"thread_id": f"{session_id}-{domain}"},
                  "recursion_limit": 12}  # stop runaway tool loops
        result = self.agents[domain].invoke({"messages": [("user", text)]}, config)
        self.last_tools[session_id] = tool_calls_this_turn(result["messages"], domain)
        return to_text(result["messages"][-1].content)

    def reset(self, session_id: str):
        self.current.pop(session_id, None)
