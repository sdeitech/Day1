"""
Streamlit UI for the single Records Assistant agent (HSS + ESS).
Run:  streamlit run app.py
"""

import os

import streamlit as st
from dotenv import load_dotenv

from agent import access
from agent.agent import RecordsAgent, DEFAULT_MODEL
from agent.store import load_store, read_source

load_dotenv()
st.set_page_config(page_title="Records Assistant - HSS + ESS", page_icon="🩺", layout="wide")

MODELS = [DEFAULT_MODEL, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"]
MODELS = list(dict.fromkeys(MODELS))

EXAMPLES = {
    "u_mehta": ["Summarize Ramesh Kumar's condition. Is he improving?",
                "Sunita Sharma ke vitals improve ho rahe hain ya decline?",
                "What was Meera Nair's last lipid panel and her allergies?",
                "Show me Fatima Khan's latest ABG"],
    "u_iyer": ["Fatima Khan ka last 2 weeks ka summary do",
               "Is Anil Gupta's kidney function getting worse?",
               "What did psychiatry note for Kavita Reddy?",
               "Vikram Singh's follow-up chest X-ray result?"],
    "u_anita": ["Sunita Sharma latest vitals and what is pending?",
                "Ramesh Kumar ki medicines list do",
                "Kavita Reddy ki details dikhao"],
    "u_rahul": ["Fatima Khan overnight status kya hai?",
                "Kavita Reddy ki psychiatry note dikhao",
                "Arjun Patel ka HbA1c trend?"],
    "u_karan": ["Ramesh Kumar ka summary do"],
    "u_priya": ["Which patients were referred to nephrology?",
                "Find all discharge summaries in the archive",
                "Which patients have tests ordered but results still pending?"],
    "u_sameer": ["Vikram Singh ka insurance claim status kya hai?",
                 "Which patients are currently admitted and who is the payer?",
                 "Show Sunita Sharma's BNP results"],
}


@st.cache_resource
def get_store():
    return load_store()


store = get_store()

# ------------------------------------------------------------------ sidebar
with st.sidebar:
    st.header("🩺 Records Assistant")
    app = st.radio("Application", ["HSS", "ESS"],
                   captions=["Health app - care team", "Enterprise app - org archive"])
    app_users = [u for u in store.users.values() if access.policy(u)["app"] == app]
    uid = st.selectbox("Logged in as (demo login)", [u["user_id"] for u in app_users],
                       format_func=lambda i: f"{store.users[i]['name']}  ·  {store.users[i]['role']}")
    user = store.users[uid]
    st.info(access.describe_access(user), icon="🔐")

    st.divider()
    api_key = os.getenv("GROQ_API_KEY") or st.text_input("Groq API key", type="password",
                                                         help="Or put GROQ_API_KEY in the .env file")
    model = st.selectbox("Groq model", MODELS)
    chat_key = f"chat_{app}_{uid}"
    if st.button("Clear chat", use_container_width=True):
        st.session_state[chat_key] = []

    st.caption("Try:")
    for ex in EXAMPLES.get(uid, []):
        if st.button(ex, key=f"ex_{uid}_{ex}", use_container_width=True):
            st.session_state["pending"] = ex

# A separate chat per (app, user) so one user's answers never show up for another user
chat = st.session_state.setdefault(chat_key, [])

st.title(f"{'🏥 HSS - Health' if app == 'HSS' else '🏢 ESS - Enterprise'} Records Assistant")
st.caption(f"Logged in as **{user['name']}** ({user['role']}). Answers come only from records you are "
           "authorized to see; missing information is reported as *Not available*.")


def render(msg):
    with st.chat_message(msg["role"]):
        st.markdown(msg["content"])
        if msg["role"] != "assistant":
            return
        for w in msg.get("warnings", []):
            st.warning(w, icon="⚠️")
        if msg.get("trace"):
            with st.expander(f"🔎 Agent steps ({len(msg['trace'])} tool calls)"):
                for i, t in enumerate(msg["trace"], 1):
                    st.markdown(f"**{i}. `{t['tool']}`** `{t['args']}`")
                    st.json(t["result"], expanded=False)
        if msg.get("sources"):
            with st.expander(f"📄 Original sources cited ({len(msg['sources'])})"):
                for s in msg["sources"]:
                    st.markdown(f"**{s}**")
                    lang = "json" if s.endswith(".json") else "csv" if s.endswith(".csv") else "text"
                    st.code(read_source(s), language=lang)


for m in chat:
    render(m)

prompt = st.chat_input("Ask about a patient or search the archive...") or st.session_state.pop("pending", None)
if prompt:
    if not api_key:
        st.error("Please add your Groq API key in the sidebar or in .env")
        st.stop()
    history = [{"role": m["role"], "content": m["content"]} for m in chat]
    user_msg = {"role": "user", "content": prompt}
    chat.append(user_msg)
    render(user_msg)
    with st.spinner("Searching records..."):
        res = RecordsAgent(store, api_key=api_key, model=model).ask(prompt, user, app, history)
    bot = {"role": "assistant", "content": res.answer, "trace": res.trace,
           "sources": res.sources, "warnings": res.warnings}
    chat.append(bot)
    render(bot)
