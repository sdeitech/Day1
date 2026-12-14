"""Streamlit UI: input on the left, output on the right.   Run with:  streamlit run app.py

Paste a text or upload an audio file. Audio is transcribed first, then the agent extracts the data.
The HTML and the styles are in view.py.
"""
import json
from datetime import date
from pathlib import Path

import streamlit as st

import guardrails
import stt
import view
from agent import ExtractionAgent
from llm import LLM
from mcp_host import MCPConnection, load_server_config

st.set_page_config(page_title="Extraction Agent (MCP)", page_icon="🔎", layout="wide")

TEXT_TAB, AUDIO_TAB = "✍️ Text", "🎙️ Audio"
LANGUAGES = {"Detect automatically": None, "English": "en", "Hindi": "hi"}
SAMPLES = {"🏥 Complete consultation": "medical_1_complete.txt",
           "🏥 Hinglish, some details missing": "medical_2_hinglish_missing.txt",
           "🚚 Complete freight request": "freight_1_complete.txt",
           "🚚 Wrong pincode and phone": "freight_2_wrong_data.txt"}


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
st.html(view.styles(dark=st.context.theme.type == "dark"))
try:
    llm = get_llm()
    servers, failures = connect_all()
except Exception as exc:
    st.error(f"Setup problem: {exc}")
    st.stop()
by_key = {s.key: s for s in servers}
audio_enabled = llm.provider == "groq"  # Whisper and the injection check run on Groq
kinds = [f"{icon(s)} {s.name}: {s.ui.get('summary', '')}" for s in servers]

state = st.session_state
state.setdefault("job", None)     # what is being processed right now; the inputs are locked meanwhile
state.setdefault("output", None)  # the result (or error) shown on the right
state.setdefault("notice", None)  # a problem with the input, shown on the left
state.setdefault("upload_id", 0)  # a new number gives an empty upload field
busy = state.job is not None


# ---- what the buttons do -------------------------------------------------------------------
def load_sample() -> None:
    if state.sample:
        state.text = (Path(__file__).parent / "samples" / SAMPLES[state.sample]).read_text(encoding="utf-8")
        state.sample = state.notice = None


def clear() -> None:
    state.text = ""
    state.output = state.notice = None
    state.upload_id += 1


def start() -> None:
    """Check the input. If it is usable, hand it over as a job; otherwise the old result stays."""
    state.notice = None
    job = {"text": "", "audio": None, "date": state.date, "language": None}
    if audio_enabled and state.tab == AUDIO_TAB:
        file = state[f"audio-{state.upload_id}"]
        if file is None:
            state.notice = "Upload an audio file first."
            return
        job.update(audio=file.getvalue(), filename=file.name, language=LANGUAGES[state.language])
    else:
        job["text"] = state.text.strip()
        try:
            guardrails.check_input(job["text"])
        except guardrails.InputRejected as exc:
            state.notice = str(exc) if job["text"] else "Paste a conversation first, or load a sample."
            return
    state.job, state.output = job, None


def process(job: dict, progress) -> dict:
    """Speech to text -> guardrails -> agent. Returns what the right side shows."""
    warnings = []
    source = {"kind": "text", "text": job["text"]}
    if job["audio"] is not None:
        progress.update(label="Listening to the recording...")
        heard = stt.transcribe(llm.client, job["filename"], job["audio"], job["language"])
        source = {"kind": "audio", "text": heard["text"], "filename": job["filename"], "segments": heard["segments"],
                  "speech_model": heard["model"]}
        if heard["unclear"]:
            warnings.append("Some parts of the recording were unclear, please check them: "
                            + " / ".join(f"“{u}”" for u in heard["unclear"]))
        guardrails.check_input(source["text"])

    progress.update(label="Extracting and checking every value...")
    if llm.provider == "groq" and guardrails.looks_like_injection(llm.client, source["text"]):
        warnings.append("This text seems to contain instructions for the AI. They are treated as plain text, "
                        "but please check the result carefully before saving.")
    results, steps = ExtractionAgent(servers, llm).run(source, job["date"])
    if not results and steps:  # the right kind of text, but the AI's answer never passed the checks
        raise RuntimeError("the AI's answer could not be used, please try again")
    return {"results": results, "steps": steps, "warnings": warnings, "source": source, "audio": job["audio"],
            "date": job["date"].isoformat(), "saved": {}}


@st.dialog("Saved records", width="large", icon="🗂️")
def show_saved() -> None:
    for server in servers:
        st.markdown(f"**{icon(server)} {server.name}**")
        try:
            for uri in (u for u in server.resource_uris() if u.startswith("records://")):
                records = json.loads(server.read_resource(uri) or "[]")
                if records:
                    st.dataframe([{"id": r["id"], "complete": r["complete"],
                                   **{k: str(v) for k, v in r["record"].items()
                                      if v is not None and not isinstance(v, (list, dict))}} for r in records],
                                 hide_index=True)
                else:
                    st.caption("Nothing saved yet.")
        except Exception as exc:
            st.warning(f"Could not read the records: {exc}")


# ---- left side -----------------------------------------------------------------------------
def render_input() -> None:
    st.html(view.panel_title(1, "Input"))
    tabs = st.tabs([TEXT_TAB, AUDIO_TAB] if audio_enabled else [TEXT_TAB], key="tab", on_change="rerun")
    with tabs[0]:
        st.selectbox("Sample", SAMPLES, index=None, key="sample", on_change=load_sample, disabled=busy,
                     placeholder="Try a sample...", label_visibility="collapsed")
        st.text_area("Conversation", key="text", height=270, disabled=busy, label_visibility="collapsed",
                     placeholder="Paste a doctor-patient conversation or a freight discussion here...")
    if audio_enabled:
        with tabs[1]:
            file = st.file_uploader("Recording", type=stt.AUDIO_TYPES, max_upload_size=stt.MAX_MB, disabled=busy,
                                    key=f"audio-{state.upload_id}", label_visibility="collapsed")
            if file:
                st.audio(file)
            st.selectbox("Language of the recording", LANGUAGES, key="language", disabled=busy)

    st.date_input("Conversation date", value=date.today(), format="DD/MM/YYYY", key="date", disabled=busy,
                  min_value=date(2000, 1, 1),
                  help="“After 5 days” or “next month” is counted from this day. Change it for an older recording.")
    left, right = st.columns([3, 1])
    left.button("Extracting..." if busy else "Extract data", icon=":material/auto_awesome:", type="primary",
                on_click=start, disabled=busy, width="stretch")
    right.button("Clear", on_click=clear, disabled=busy, width="stretch")
    if state.notice:
        st.warning(state.notice)
    st.caption("The input is sent to Groq's free API. Use made-up data, not real patient details."
               if audio_enabled else f"Runs on {llm.label}.")


# ---- right side ----------------------------------------------------------------------------
def render_steps(steps: list[dict]) -> None:
    st.caption("What the LLM submitted in each round, and what the checks said about it.")
    for number, step in enumerate(steps, 1):
        server = by_key.get(step["server"])
        failed = step["result"].get("problems") or step["result"].get("error")
        name = f"{icon(server)} {server.name}" if server else "❓"
        with st.expander(f"{'⚠️' if failed else '✅'} Round {number}: {name} › `{step['tool']}`"):
            st.markdown("**Submitted by the LLM**")
            st.json(step["args"], expanded=False)
            st.markdown("**Result of the checks**")
            st.json(step["result"], expanded=1)


def render_result(output: dict, key: str) -> None:
    server, entry, source = by_key[key], output["results"][key], output["source"]
    result = entry["result"]
    fields, missing = result["fields"], result["missing_required"]
    summary = {k: result[k] for k in ("record", "inferred", "missing_required")}

    title, save, download = st.columns([2, 1, 1], vertical_alignment="center")
    title.markdown(f"**{icon(server)} {server.name}**")
    if saved_id := output["saved"].get(key):
        save.button(f"Saved: {saved_id}", icon=":material/check:", key=f"save-{key}", disabled=True, width="stretch")
    elif save.button("Save", icon=":material/save:", key=f"save-{key}", type="primary", width="stretch",
                     help="Check the values first. Only you can save, the AI can't."):
        # The server checks everything again before it writes.
        reply = server.call_tool("save_record", {"fields": entry["submitted"], "source": source,
                                                 "conversation_date": output["date"]})
        if "error" in reply:
            st.error(f"Could not save: {reply['error']}")
        else:
            output["saved"][key] = reply["id"]
            st.toast(f"Saved as {reply['id']}", icon="✅")
            st.rerun()
    download.download_button("JSON", icon=":material/download:", key=f"download-{key}", width="stretch",
                             data=json.dumps({**summary, "fields": fields, "source": source},
                                             ensure_ascii=False, indent=2),
                             file_name=f"{key}_extraction.json", mime="application/json")

    st.html(view.tiles(fields))
    if missing:
        st.warning("**Required but missing (null):** " + ", ".join(view.full_label(m) for m in missing))

    table, text, record, steps = st.tabs(["📋 Fields", "📄 Source text", "🧾 JSON", "🔧 Agent steps"], key=f"view-{key}")
    with table:
        st.html(view.table(fields, with_audio=bool(source.get("segments"))))
        st.caption("\\* required · Start → end is the position in the source text, counted in characters from 0.")
    with text:
        if output["audio"]:
            st.audio(output["audio"])
        st.html(view.source_text(source["text"], fields))
        st.caption("Green: extracted · Yellow: inferred · Hover over a highlight to see the field and its position.")
    with record:
        st.json(summary)
        st.caption("The downloaded file also has the status and position of every field, and the source text.")
    with steps:
        render_steps(output["steps"])


def render_output() -> None:
    st.html(view.panel_title(2, "Output"))
    output = state.output
    if output is None:
        st.html(view.empty("📋", "No result yet", "Add a conversation on the left and press “Extract data”.", kinds))
        return
    if "error" in output:
        (st.warning if output["rejected"] else st.error)(output["error"])
        return
    for warning in output["warnings"]:
        st.warning(warning)
    for key in output["results"]:
        render_result(output, key)
    if not output["results"]:
        st.html(view.empty("🤷", "Nothing to extract", "This text is neither of the two kinds I can handle:", kinds))
        if output["audio"]:
            st.info(f"What I heard: “{output['source']['text'][:500]}”")


# ---- page ----------------------------------------------------------------------------------
head, button = st.columns([5, 1], vertical_alignment="center")
head.html(view.header())
if button.button("Saved records", icon=":material/folder_open:", disabled=busy, width="stretch"):
    show_saved()
for key, error in failures.items():
    st.error(f"{key}: could not start ({error}). Fix it and restart the app.")
if not servers:
    st.error("No MCP servers are running. Check mcp_servers.json.")
    st.stop()

left_side, right_side = st.columns([5, 7], gap="medium")
with left_side, st.container(border=True, key="input_panel"):
    render_input()
with right_side, st.container(border=True, key="output_panel"):
    if not busy:
        render_output()
    else:
        st.html(view.panel_title(2, "Output"))
        progress = st.status("Working...", expanded=False)
        # If the page reruns meanwhile (e.g. switching tabs), the job is still there and simply starts again.
        try:
            state.output = process(state.job, progress)
        except guardrails.InputRejected as exc:
            state.output = {"error": str(exc), "rejected": True}
        except Exception as exc:
            hint = ("Is Ollama running?" if llm.provider == "ollama"
                    else "Free-tier limit reached or bad API key. Wait a minute and try again.")
            state.output = {"error": f"The AI call failed: {exc}\n\n{hint}", "rejected": False}
        state.job = None
        st.rerun()
