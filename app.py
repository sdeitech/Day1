"""Streamlit chat UI: the MCP host.   Run with:  streamlit run app.py

One chat, one agent, connected to every MCP server in mcp_servers.json.
"""
import json

import streamlit as st

from agent import Agent
from llm import LLM
from mcp_host import MCPConnection, load_server_config

st.set_page_config(page_title="Booking Agent (MCP)", page_icon="🤖")


@st.cache_resource
def get_llm() -> LLM:
    return LLM()


@st.cache_resource(show_spinner="Starting MCP servers...")
def connect_all() -> tuple[list[MCPConnection], dict[str, str]]:
    """Connect to every configured MCP server once; connections stay open across reruns."""
    connections, failures = [], {}
    for key, config in load_server_config().items():
        try:
            connections.append(MCPConnection(key, config))
        except Exception as exc:  # one broken server shouldn't take down the others
            failures[key] = str(exc)
    return connections, failures


def icon(server: MCPConnection) -> str:
    return server.ui.get("icon", "🔌")


# ---- setup -----------------------------------------------------------------------
try:
    llm = get_llm()
    servers, failures = connect_all()
except Exception as exc:
    st.error(f"Setup problem: {exc}")
    st.stop()
by_key = {s.key: s for s in servers}

# ---- sidebar ---------------------------------------------------------------
with st.sidebar:
    st.title("🤖 Booking Agent")
    st.caption(f"MCP host · LLM: `{llm.label}`")

    st.subheader("Connected MCP servers")
    for server in servers:
        with st.expander(f"{icon(server)} {server.name} · {len(server.tools)} tools"):
            st.caption("Tools (discovered with `list_tools`):")
            for tool in server.tools:
                st.markdown(f"- `{tool.name}`: {(tool.description or '').splitlines()[0]}")
            st.caption("Bookings (MCP resource):")
            try:
                for uri in server.resource_uris():
                    records = json.loads(server.read_resource(uri) or "[]")
                    if records:
                        st.dataframe(records, hide_index=True)
                    else:
                        st.write("No bookings yet.")
            except Exception as exc:
                st.warning(f"Could not read resources: {exc}")
    for key, error in failures.items():
        st.error(f"❌ {key}: could not start ({error}). Fix it and restart the app.")

    show_steps = st.toggle("Show agent steps", value=True,
                           help="See which MCP tools the agent called and what they returned.")
    if st.button("🔄 New conversation", use_container_width=True):
        st.session_state.pop("chat", None)
        st.rerun()

if not servers:
    st.error("No MCP servers are running. Check mcp_servers.json.")
    st.stop()

# ---- conversation state --------------------------------------------------------------
# history = what the LLM sees; display = what the UI shows (incl. tool steps)
chat = st.session_state.setdefault("chat", {"history": [], "display": []})


def render_steps(steps: list[dict]) -> None:
    if show_steps:
        for step in steps:
            failed = isinstance(step["result"], dict) and "error" in step["result"]
            server = by_key.get(step.get("server"))
            source = f"{icon(server)} {server.name} ›" if server else "❓"
            with st.expander(f"{'⚠️' if failed else '🔧'} {source} `{step['tool']}`"):
                st.markdown("**Arguments**")
                st.json(step["args"])
                st.markdown("**Result**")
                st.json(step["result"])


st.header("🤖 Booking Agent")
with st.chat_message("assistant"):
    lines = [f"- {icon(s)} **{s.name}**: {s.ui.get('summary', '')}" for s in servers]
    st.markdown("Hi! I can help you with:\n" + "\n".join(lines) + "\n\nWhat would you like to do?")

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
                reply, steps = Agent(servers, llm).chat(chat["history"], prompt)
            except Exception as exc:
                del chat["history"][before:]  # drop the half-finished turn
                hint = ("Is Ollama running?" if llm.provider == "ollama"
                        else "Free-tier limit reached or bad API key. Wait a minute and try again.")
                st.error(f"The LLM call failed: {exc}\n\n{hint}")
                st.stop()

    chat["display"].append({"role": "user", "content": prompt})
    chat["display"].append({"role": "assistant", "content": reply, "steps": steps})
    st.rerun()  # redraw so the sidebar's bookings are up to date
