"""Streamlit UI for testing the clinic + flower shop assistant.

Run:  streamlit run app.py   ->  http://localhost:8501
"""
import uuid

import streamlit as st

from chat import Chat
from agents import clinic, flower

st.set_page_config(page_title="Clinic + Flower Assistant", page_icon="🌸", layout="wide")

WELCOME_MD = (
    "👋 **Hi! I can help with:**\n\n"
    "1. 🏥 **Clinic appointments** — check slots, book, cancel\n"
    "2. 💐 **Flower orders** — browse, order, track, cancel\n\n"
    "Type **1** or **2**, tap a shortcut below, or just tell me what you need."
)

# button label -> message actually sent to the assistant
QUICK = {
    "📅 Book appointment": "I'd like to book an appointment",
    "🩺 Check slots": "What appointment slots are available?",
    "💐 Browse flowers": "Show me the flowers you have",
    "📦 Track order": "I want to track my order",
    "❌ Cancel": "I want to cancel",
}

DOMAIN_LABELS = {"clinic": "🏥 Clinic assistant", "flower": "💐 Flower assistant"}


@st.cache_resource
def get_chat() -> Chat:
    """Build the agents once per server process (not on every Streamlit rerun)."""
    return Chat()


chat = get_chat()

if "sid" not in st.session_state:  # one id per browser tab
    st.session_state.sid = uuid.uuid4().hex
    st.session_state.messages = [{"role": "assistant", "content": WELCOME_MD}]
sid = st.session_state.sid


def new_chat():
    chat.reset(sid)
    st.session_state.sid = uuid.uuid4().hex  # fresh id => fresh LangGraph thread/memory
    st.session_state.messages = [{"role": "assistant", "content": WELCOME_MD}]


def show_tools(tools):
    """List the tools the agent called for a message (name, arguments, result)."""
    if not tools:
        return
    with st.expander(f"🔧 Tools used ({len(tools)})"):
        for t in tools:
            st.markdown(f"**{t['agent']}.{t['name']}**")
            st.json(t["args"], expanded=False)
            if t["result"]:
                st.caption(f"→ {t['result'][:300]}")


def queue_quick(label):
    st.session_state.pending = QUICK[label]


st.title("🌸 Clinic & Flower Shop Assistant")
st.caption("Multi-agent test console — chat on the left, live data on the right.")

left, right = st.columns([3, 2], gap="large")

# ---------------- chat (left) ----------------
with left:
    domain_slot = st.empty()

    box = st.container(height=480)
    with box:
        for m in st.session_state.messages:
            with st.chat_message(m["role"]):
                st.markdown(m["content"])
                show_tools(m.get("tools"))

    cols = st.columns(len(QUICK) + 1)
    for col, label in zip(cols, QUICK):
        col.button(label, key=f"q_{label}", on_click=queue_quick, args=(label,),
                   width="stretch")
    cols[-1].button("🗑 New chat", on_click=new_chat, width="stretch")

    text = st.chat_input("Type a message and press Enter…") or st.session_state.pop("pending", None)
    if text and text.strip():
        text = text.strip()
        st.session_state.messages.append({"role": "user", "content": text})
        with box:
            with st.chat_message("user"):
                st.markdown(text)
            with st.chat_message("assistant"):
                with st.spinner("Thinking…"):
                    reply = chat.reply(sid, text)
                st.markdown(reply)
                tools = chat.last_tools.get(sid, [])
                show_tools(tools)
        st.session_state.messages.append({"role": "assistant", "content": reply, "tools": tools})

    domain_slot.markdown(f"**{DOMAIN_LABELS.get(chat.current.get(sid), '💬 Choose a service to begin')}**")

# ---------------- live data (right) ----------------
# Rendered after the chat block so it reflects any booking/order made this turn.
with right:
    st.subheader("📊 Live data")
    t_slots, t_book, t_stock, t_orders = st.tabs(
        ["Clinic slots", "Bookings", "Flower stock", "Orders"])

    with t_slots:
        st.dataframe(
            [{"Doctor": d, "Available slots": ", ".join(s) or "—"} for d, s in clinic.SLOTS.items()],
            hide_index=True, width="stretch")
    with t_book:
        st.dataframe(
            [{"ID": i, "Patient": b["patient"], "Phone": b["phone"], "Doctor": b["doctor"],
              "Slot": b["slot"]} for i, b in clinic.BOOKINGS.items()],
            hide_index=True, width="stretch",
            column_order=["ID", "Patient", "Phone", "Doctor", "Slot"])
    with t_stock:
        st.dataframe(
            [{"Item": n, "Price (Rs)": v["price"], "Stock": v["stock"]}
             for n, v in flower.CATALOG.items()],
            hide_index=True, width="stretch")
    with t_orders:
        st.dataframe(
            [{"ID": i, "Customer": o["customer"], "Item": o["item"], "Qty": o["qty"],
              "Date": o["date"], "Total (Rs)": o["total"], "Status": o["status"]}
             for i, o in flower.ORDERS.items()],
            hide_index=True, width="stretch",
            column_order=["ID", "Customer", "Item", "Qty", "Date", "Total (Rs)", "Status"])
    st.caption("_Data is in-memory and resets when the server restarts. "
               "Booking IDs look like `BK001`, order IDs like `FL001`._")
