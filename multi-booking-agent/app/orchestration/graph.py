"""The ONE LangGraph workflow used for every domain.

Each user turn (message, option selection, approval, rejection, booking action) is one graph run on the
conversation's thread. LangGraph checkpoints the state after every node in PostgreSQL, so a turn
resumes after a restart. Booking truth stays in the business tables.
"""
from __future__ import annotations

from langgraph.graph import END, START, StateGraph

from app.core.state import GraphState
from app.orchestration import nodes


def build_graph(checkpointer):
    g = StateGraph(GraphState)
    g.add_node("understand", nodes.understand)
    g.add_node("route", nodes.route)
    g.add_node("discover", nodes.discover)
    g.add_node("manage", nodes.manage)
    g.add_node("clarify", nodes.clarify)
    g.add_node("select", nodes.select)
    g.add_node("approve", nodes.approve)
    g.add_node("reject", nodes.reject)
    g.add_node("booking_action", nodes.booking_action)

    g.add_conditional_edges(START, nodes.route_event, {
        "understand": "understand", "select": "select", "approve": "approve", "reject": "reject",
        "booking_action": "booking_action",
    })
    g.add_edge("understand", "route")
    g.add_edge("route", "discover")
    g.add_edge("discover", "manage")
    g.add_edge("booking_action", "manage")
    g.add_edge("manage", "clarify")
    g.add_edge("clarify", END)
    g.add_edge("select", END)
    g.add_edge("approve", END)
    g.add_edge("reject", END)
    return g.compile(checkpointer=checkpointer)
