"""Browser chat UI for the Clinic + Shop agent.

    streamlit run web_app.py      ->  opens http://localhost:8501
"""
import uuid

import streamlit as st
from dotenv import load_dotenv

load_dotenv()

from langchain_core.messages import AIMessage, HumanMessage  # noqa: E402
from langgraph.types import Command  # noqa: E402

st.set_page_config(page_title="Clinic & Shop Assistant", page_icon="🏥")
st.title("🏥🛒 Clinic & Shop Assistant")
st.caption("Book doctor appointments or order products, all in one chat.")

try:
    from agent import data
    from agent.graph import _text, build_graph
except Exception as e:  # usually a missing API key / model package
    st.error(f"Could not start the agent: {e}\n\nCheck your `.env` file (API key and MODEL).")
    st.stop()


def new_chat():
    st.session_state.graph = build_graph()
    st.session_state.config = {"configurable": {"thread_id": str(uuid.uuid4())}}


if "graph" not in st.session_state:
    new_chat()
graph, config = st.session_state.graph, st.session_state.config


def run(inp):
    try:
        with st.spinner("Thinking…"):
            graph.invoke(inp, config)
    except Exception as e:
        st.session_state.error = str(e)
    st.rerun()


# ---------------------------------------------------------------- sidebar --
with st.sidebar:
    if st.button("🆕 New chat", use_container_width=True):
        new_chat()
        st.rerun()
    st.subheader("📅 Appointments")
    st.dataframe([{k: a[k] for k in ("appointment_id", "doctor_name", "date", "time", "patient_name", "status")}
                  for a in data.APPOINTMENTS.values()] or [{"info": "none yet"}], hide_index=True)
    st.subheader("📦 Orders")
    st.dataframe([{k: o[k] for k in ("order_id", "customer_name", "grand_total", "payment_method", "status")}
                  for o in data.ORDERS.values()] or [{"info": "none yet"}], hide_index=True)
    st.caption("Try: *I need a dentist tomorrow morning* or *Show me electronics*")

# ---------------------------------------------------------- chat history ---
state = graph.get_state(config)
for m in state.values.get("messages", []):
    if isinstance(m, HumanMessage):
        st.chat_message("user").write(m.content)
    elif isinstance(m, AIMessage) and _text(m):
        st.chat_message("assistant").write(_text(m))

if err := st.session_state.pop("error", None):
    st.error(err)

# ------------------------------------------------------- approval panel ----
interrupts = [i for t in state.tasks for i in t.interrupts]
if interrupts:
    with st.chat_message("assistant"):
        st.warning("⚠️ Please approve this action")
        for a in interrupts[0].value["actions"]:
            st.markdown(f"**{a['tool'].replace('_', ' ').title()}**")
            st.json(a["args"])
        c1, c2 = st.columns(2)
        if c1.button("✅ Approve", use_container_width=True, type="primary"):
            run(Command(resume={"approved": True}))
        if c2.button("❌ Decline", use_container_width=True):
            run(Command(resume={"approved": False}))
        with st.form("change", clear_on_submit=True):
            change = st.text_input("…or ask for a change (e.g. *make it 11:00 instead*)")
            if st.form_submit_button("Send change") and change:
                run(Command(resume={"approved": False, "feedback": change}))

# ------------------------------------------------------------- input -------
if prompt := st.chat_input("Type your message…", disabled=bool(interrupts)):
    run({"messages": [HumanMessage(prompt)]})
