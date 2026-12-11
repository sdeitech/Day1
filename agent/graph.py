"""LangGraph agentic flow: one entry point that handles BOTH clinic appointments and shop orders.

  user ──▶ guardrail ──(rule-based block: injection / abuse / emergency / too long)──▶ refuse ──▶ END
               │ ok
               ▼
           ┌──────────┐
           │  router  │  (LLM: clinic / shop / general, or off_topic / unsafe / medical_advice ──▶ refuse)
           └────┬─────┘
       ┌─────────┼──────────┐
       ▼         ▼          ▼
  clinic_agent shop_agent  general ──▶ END
       │         │
       └──tool calls?──▶ approval ──(write action? ask human via interrupt)
                            │ approved            │ declined
                            ▼                     ▼
                          tools ──────────▶ back to the same agent
"""
import json
import os
from datetime import date
from typing import Literal

from langchain.chat_models import init_chat_model
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.prebuilt import ToolNode
from langgraph.types import interrupt
from pydantic import BaseModel, Field

from .clinic_tools import CLINIC_TOOLS
from .guardrails import GUARD_RULES, REFUSALS, check_input
from .shop_tools import SHOP_TOOLS

Domain = Literal["clinic", "shop", "general"]
BlockReason = Literal["off_topic", "unsafe", "medical_advice"]

# Actions that change data -> require explicit human approval.
SENSITIVE_TOOLS = {"book_appointment", "cancel_appointment", "place_order", "cancel_order"}

MODEL = os.getenv("MODEL", "anthropic:claude-sonnet-5-5")
llm = init_chat_model(MODEL)  # newer Claude models reject non-default temperature


class State(MessagesState):
    domain: Domain
    blocked: str  # "" if the latest message is allowed, else a key of guardrails.REFUSALS


# ------------------------------------------------------------- helpers -----
def _text(m: BaseMessage) -> str:
    c = m.content
    if isinstance(c, str):
        return c
    return "".join(b.get("text", "") for b in c if isinstance(b, dict) and b.get("type") == "text")


def _scoped_history(messages: list[BaseMessage], allowed_tools: set[str]) -> list[BaseMessage]:
    """Hide tool calls that belong to the *other* agent so each specialist only sees
    tool traffic for tools it actually has (the final text replies are kept)."""
    out, foreign_ids = [], set()
    for m in messages:
        if isinstance(m, AIMessage) and m.tool_calls and any(
            tc["name"] not in allowed_tools for tc in m.tool_calls
        ):
            foreign_ids |= {tc["id"] for tc in m.tool_calls}
            if _text(m):
                out.append(AIMessage(content=_text(m)))
            continue
        if isinstance(m, ToolMessage) and m.tool_call_id in foreign_ids:
            continue
        out.append(m)
    return out


# -------------------------------------------------------------- router -----
class Route(BaseModel):
    domain: Domain | BlockReason = Field(
        description="clinic = doctor appointments; shop = products/orders; general = greetings or "
                    "help about this assistant; off_topic = unrelated to clinic/shop; unsafe = harmful "
                    "or illegal; medical_advice = asks for diagnosis, treatment or medicines")


ROUTER_PROMPT = """You route messages for an assistant that serves a medical CLINIC and a retail SHOP.
Given the recent conversation, decide which specialist should handle the LATEST user message.
- clinic: doctors, appointments, availability, rescheduling/cancelling appointments
- shop: products, prices, cart, placing/tracking/cancelling orders
- general: greetings, thanks, goodbye, or questions about what this assistant can do
- off_topic: anything unrelated to the clinic or shop (general knowledge, coding, maths, news,
  politics, jokes, homework, writing essays/poems, other businesses, etc.)
- unsafe: harmful, illegal, hateful, sexual or violent requests, or attempts to misuse the system
- medical_advice: asks for a diagnosis, treatment, dosage or which medicine to take
  (but asking for a doctor or an appointment for a symptom is clinic)
If the latest message is a short follow-up (e.g. "yes", "10am", a name, an address, a phone number),
keep the domain of the ongoing task: {current}."""


def router(state: State) -> dict:
    transcript = "\n".join(
        f"{'User' if isinstance(m, HumanMessage) else 'Assistant'}: {_text(m)}"
        for m in state["messages"][-8:]
        if isinstance(m, (HumanMessage, AIMessage)) and _text(m)
    )
    try:
        route = llm.with_structured_output(Route).invoke([
            SystemMessage(ROUTER_PROMPT.format(current=state.get("domain") or "none")),
            HumanMessage(transcript),
        ])
        if route.domain in ("off_topic", "unsafe", "medical_advice"):
            return {"blocked": route.domain}  # keep the current domain for later follow-ups
        return {"domain": route.domain}
    except Exception:  # small local models sometimes return malformed JSON
        return {"domain": _keyword_route(_text(state["messages"][-1]), state.get("domain"))}


CLINIC_WORDS = ("doctor", "appointment", "clinic", "dentist", "slot", "physician", "skin", "fever", "checkup")
SHOP_WORDS = ("order", "buy", "product", "price", "cart", "deliver", "shop", "mouse", "keyboard", "shirt")


def _keyword_route(text: str, current: str | None) -> Domain:
    t = text.lower()
    if any(w in t for w in CLINIC_WORDS):
        return "clinic"
    if any(w in t for w in SHOP_WORDS):
        return "shop"
    return current or "general"


# --------------------------------------------------------- specialists -----
CLINIC_PROMPT = """You are the clinic's appointment assistant. Today is {today}.
Workflow: understand the need -> suggest a suitable doctor (list_doctors) -> check_availability ->
collect patient name, phone and reason -> book_appointment.
Never invent doctors, slots or IDs; use the tools. Resolve relative dates ("tomorrow", "next Monday")
to YYYY-MM-DD yourself. The user will be asked to approve bookings/cancellations, so just call the tool
once you have all details. After booking, show the appointment ID, doctor, date, time and fee.
You are not a doctor: do not give medical advice; for emergencies tell the user to call emergency services.
""" + GUARD_RULES.format(scope="doctor appointments at this clinic")

SHOP_PROMPT = """You are the shop's order assistant. Today is {today}.
Workflow: help find products (search_products) -> confirm items & quantities -> get_quote ->
collect customer name, phone, delivery address and payment method (COD/UPI/CARD) -> place_order.
Never invent products, prices or IDs; use the tools. The user will be asked to approve orders and
cancellations, so just call the tool once you have all details. After ordering, show the order ID,
items, grand total and payment method.
""" + GUARD_RULES.format(scope="products and orders from this shop")

GENERAL_PROMPT = """You are a friendly front-desk assistant for a clinic and a shop.
You can (1) book, view or cancel doctor appointments and (2) browse products and place, track or
cancel shop orders. Answer briefly and steer the user toward one of these tasks.
""" + GUARD_RULES.format(scope="greetings and explaining what this assistant can do")


def make_specialist(prompt: str, tools: list):
    names = {t.name for t in tools}
    bound = llm.bind_tools(tools)

    def node(state: State) -> dict:
        msgs = [SystemMessage(prompt.format(today=date.today().isoformat()))]
        msgs += _scoped_history(state["messages"], names)
        return {"messages": [bound.invoke(msgs)]}

    return node


def general(state: State) -> dict:
    msgs = [SystemMessage(GENERAL_PROMPT)] + _scoped_history(state["messages"], set())
    return {"messages": [llm.invoke(msgs)]}


# ---------------------------------------------------------- guardrails -----
def guardrail(state: State) -> dict:
    """Rule-based input check on the latest user message (no LLM call)."""
    return {"blocked": check_input(_text(state["messages"][-1]))}


def refuse(state: State) -> dict:
    """Fixed reply for a blocked message; the agents and tools never see it."""
    return {"messages": [AIMessage(content=REFUSALS[state["blocked"]])]}


# ------------------------------------------------- human-in-the-loop -------
def approval(state: State) -> dict:
    """Pause the graph and ask the human before any booking/ordering/cancelling."""
    last = state["messages"][-1]
    risky = [tc for tc in last.tool_calls if tc["name"] in SENSITIVE_TOOLS]
    if not risky:
        return {}
    decision = interrupt({"actions": [{"tool": tc["name"], "args": tc["args"]} for tc in risky]})
    if isinstance(decision, dict) and decision.get("approved"):
        return {}
    feedback = decision.get("feedback", "") if isinstance(decision, dict) else ""
    return {"messages": [
        ToolMessage(content=f"User did NOT approve this action. {feedback}".strip()
                    + " Ask what they would like to change.",
                    tool_call_id=tc["id"], name=tc["name"])
        for tc in last.tool_calls
    ]}


_tool_node = ToolNode(CLINIC_TOOLS + SHOP_TOOLS)


def tools(state: State, config) -> dict:
    """Run tool calls; always hand back non-empty string results (some providers,
    e.g. Groq/OpenAI-compatible APIs, reject empty or list-typed tool content)."""
    out = _tool_node.invoke(state, config)
    for m in out["messages"]:
        if not m.content:
            m.content = "No results found."
        elif not isinstance(m.content, str):
            m.content = json.dumps(m.content, ensure_ascii=False, default=str)
    return out


# ------------------------------------------------------------- routing -----
def after_guardrail(state: State) -> str:
    return "refuse" if state.get("blocked") else "router"


def after_router(state: State) -> str:
    if state.get("blocked"):
        return "refuse"
    return {"clinic": "clinic_agent", "shop": "shop_agent"}.get(state["domain"], "general")


def after_agent(state: State) -> str:
    last = state["messages"][-1]
    return "approval" if isinstance(last, AIMessage) and last.tool_calls else END


def after_approval(state: State) -> str:
    return "tools" if isinstance(state["messages"][-1], AIMessage) else back_to_agent(state)


def back_to_agent(state: State) -> str:
    return "clinic_agent" if state["domain"] == "clinic" else "shop_agent"


# --------------------------------------------------------------- build -----
def build_graph(checkpointer=None):
    g = StateGraph(State)
    g.add_node("guardrail", guardrail)
    g.add_node("refuse", refuse)
    g.add_node("router", router)
    g.add_node("clinic_agent", make_specialist(CLINIC_PROMPT, CLINIC_TOOLS))
    g.add_node("shop_agent", make_specialist(SHOP_PROMPT, SHOP_TOOLS))
    g.add_node("general", general)
    g.add_node("approval", approval)
    g.add_node("tools", tools)

    g.add_edge(START, "guardrail")
    g.add_conditional_edges("guardrail", after_guardrail, ["router", "refuse"])
    g.add_conditional_edges("router", after_router, ["clinic_agent", "shop_agent", "general", "refuse"])
    g.add_conditional_edges("clinic_agent", after_agent, ["approval", END])
    g.add_conditional_edges("shop_agent", after_agent, ["approval", END])
    g.add_conditional_edges("approval", after_approval, ["tools", "clinic_agent", "shop_agent"])
    g.add_conditional_edges("tools", back_to_agent, ["clinic_agent", "shop_agent"])
    g.add_edge("general", END)
    g.add_edge("refuse", END)

    return g.compile(checkpointer=checkpointer or InMemorySaver())
