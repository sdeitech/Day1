"""Streamlit chat UI.   Run with:  streamlit run app.py"""
import streamlit as st

import store
from agent import Agent
from domains import load_domains
from llm import get_client

st.set_page_config(page_title="Booking Agent", page_icon="🤖")


@st.cache_resource
def llm():
    return get_client()


domains = load_domains()

# ---- sidebar ---------------------------------------------------------------
with st.sidebar:
    st.title("🤖 Booking Agent")
    key = st.radio("Business", list(domains),
                   format_func=lambda k: f"{domains[k].icon} {domains[k].name}")
    domain = domains[key]

    try:
        client, model, provider = llm()
        st.caption(f"LLM: **{provider}** / `{model}`")
    except Exception as exc:
        st.error(f"LLM setup problem: {exc}")
        st.stop()

    show_steps = st.toggle("Show agent steps", value=True,
                           help="See which tools the agent called and what they returned.")
    if st.button("🔄 New conversation", use_container_width=True):
        st.session_state.pop(f"chat_{key}", None)
        st.rerun()

    with st.expander("📒 Bookings saved"):
        records = store.list_records(key)
        if records:
            st.dataframe(records, hide_index=True)
        else:
            st.write("No bookings yet.")

# ---- conversation state (one per business) -------------------------------------
# history = what the LLM sees; display = what the UI shows (incl. tool steps)
chat = st.session_state.setdefault(f"chat_{key}", {"history": [], "display": []})


def render_steps(steps: list[dict]) -> None:
    if show_steps:
        for step in steps:
            failed = isinstance(step["result"], dict) and "error" in step["result"]
            with st.expander(f"{'⚠️' if failed else '🔧'} `{step['tool']}`"):
                st.markdown("**Arguments**")
                st.json(step["args"])
                st.markdown("**Result**")
                st.json(step["result"])


st.header(f"{domain.icon} {domain.name}")
with st.chat_message("assistant"):
    st.write(domain.welcome)

for item in chat["display"]:
    with st.chat_message(item["role"]):
        render_steps(item.get("steps", []))
        st.write(item["content"])

if prompt := st.chat_input("Type your message..."):
    with st.chat_message("user"):
        st.write(prompt)

    with st.chat_message("assistant"):
        before = len(chat["history"])
        with st.spinner("Thinking..."):
            try:
                reply, steps = Agent(domain, client, model).chat(chat["history"], prompt)
            except Exception as exc:
                del chat["history"][before:]  # drop the half-finished turn
                hint = "Is Ollama running?" if provider == "ollama" else "Check your API key / rate limit."
                st.error(f"The LLM call failed: {exc}\n\n{hint}")
                st.stop()

    chat["display"].append({"role": "user", "content": prompt})
    chat["display"].append({"role": "assistant", "content": reply, "steps": steps})
    st.rerun()  # redraw so the sidebar's booking list is up to date
