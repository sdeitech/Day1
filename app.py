"""Liquid-glass Streamlit chat UI for the booking agent.  Run:  streamlit run app.py"""
import html
import json

import streamlit as st
import streamlit.components.v1 as components

from agent import BookingAgent, OllamaError
from ui_theme import GLASS_CSS, GLASS_JS

st.set_page_config(page_title="Booking Agent", page_icon="✨", layout="centered")
st.markdown(GLASS_CSS, unsafe_allow_html=True)
components.html(GLASS_JS, height=0)

ss = st.session_state
if "agent" not in ss:
    ss.agent = BookingAgent()
    ss.chat = []  # (role, text, tool_logs)
agent: BookingAgent = ss.agent

EXAMPLES = [
    ("🦷", "I have a toothache, need to see someone tomorrow morning"),
    ("💐", "Send 12 red roses to my mom on Friday"),
    ("🤔", "I want to book something"),
    ("🔎", "Check my appointment #1"),
]
FIELD_LABELS = {
    "clinic": [("doctor", "Doctor"), ("date", "Date"), ("time", "Time"), ("name", "Patient"),
               ("phone", "Phone"), ("reason", "Reason")],
    "florist": [("items", "Flowers"), ("date", "Delivery date"), ("slot", "Window"),
                ("address", "Address"), ("name", "Customer"), ("phone", "Phone"), ("card", "Card")],
}
ASKED_FIELDS = {"doctor": ["doctor"], "date": ["date"], "time": ["time"], "name_phone": ["name", "phone"],
                "reason": ["reason"], "items": ["items"], "qty": ["items"], "slot": ["slot"],
                "address": ["address"], "card": ["card"]}


def queue(text: str) -> None:
    ss.queued = text


def new_conversation() -> None:
    agent.reset()
    ss.chat = []


LOC_LABEL = "Your area or city"

# Browser geolocation -> types "lat, lon" into the location box (same-origin iframe, like GLASS_JS).
GEO_BUTTON = """
<style>
 body{margin:0;font-family:"Source Sans Pro",sans-serif}
 button{width:100%;padding:.5rem .8rem;border-radius:14px;cursor:pointer;color:#f3ecff;font-size:.92rem;
   background:linear-gradient(135deg,rgba(255,255,255,.16),rgba(255,255,255,.05));
   border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(10px)}
 button:hover{border-color:rgba(160,210,255,.7);box-shadow:0 0 18px rgba(120,170,255,.35)}
 small{color:#cbbfe6;display:block;margin-top:4px;font-size:.75rem}
</style>
<button id="g">📡 Use my current location</button><small id="m"></small>
<script>
const m = document.getElementById("m");
document.getElementById("g").onclick = () => {
  if (!navigator.geolocation) { m.textContent = "Location isn't available in this browser."; return; }
  m.textContent = "Asking the browser for your location…";
  navigator.geolocation.getCurrentPosition(pos => {
    const v = pos.coords.latitude.toFixed(5) + ", " + pos.coords.longitude.toFixed(5);
    const el = window.parent.document.querySelector('input[aria-label="LABEL"]');
    if (!el) { m.textContent = "Couldn't find the location box."; return; }
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", {bubbles: true}));
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", code: "Enter", keyCode: 13, bubbles: true}));
    el.blur();
    m.textContent = "Got it.";
  }, err => { m.textContent = "Couldn't get your location (" + err.message + "). Type your area instead."; },
     {enableHighAccuracy: false, timeout: 10000});
};
</script>
""".replace("LABEL", LOC_LABEL)


def set_location() -> None:
    rb = agent.rules
    text = ss.get("loc_text", "").strip()
    if not rb:
        ss.loc_status = "Real places need the hybrid or rules brain."
    elif not text:
        rb.location, ss.loc_status = None, ""
    else:
        label = rb.set_location(text)
        ss.loc_status = f"📍 Near {label}: real places on" if label else f"⚠️ {rb.location_error}"


def brain_state() -> dict:
    """What the agent currently knows (only the rule brain exposes its memory)."""
    rb = agent.rules
    if not rb:
        return {"domain": None, "llm": True}
    return {"domain": rb.domain, "s": rb.s, "asked": rb.asked, "confirming": rb.confirming, "llm": False,
            "understood": rb.last_understanding, "nlu": rb.nlu, "location": rb.location}


def fmt_value(key: str, s: dict):
    v = s.get(key)
    if key == "doctor" and v:
        return f"{v['name'].replace('Dr. ', 'Dr ')}"
    if key == "items":
        items = [it for it in (v or {}).values()]
        if not items:
            return None
        return ", ".join(f"{it['qty'] or '?'} {it['flower']['color']} {it['flower']['name']}" for it in items)
    if key == "card" and v == "":
        return "(none)"
    return v


def render_hero(domain, place=None) -> str:
    def card(kind, icon, title, sub):
        if place and kind == domain:  # a real nearby business was chosen
            title, sub = html.escape(place["name"]), f"Real place · {place['km']} km · demo booking"
        active = " active" if domain == kind else ""
        return (f'<div class="biz {kind}{active}"><b><span class="dot"></span>{icon} {title}</b>'
                f"<small>{sub}</small></div>")
    return ('<div class="hero"><h1>Booking Agent</h1>'
            "<p>One conversation · two businesses · real tools</p>"
            '<div class="biz-row">'
            + card("clinic", "🩺", "CityCare Clinic", "Doctor appointments")
            + card("florist", "💐", "Petal &amp; Stem", "Flower deliveries")
            + "</div></div>")


def understood_line(state: dict) -> str:
    u = state.get("understood") or {}
    if u.get("source") == "llm":
        return f'<p class="status">🧠 Understood by LLM · intent: <b>{html.escape(str(u.get("intent")))}</b></p>'
    if u.get("source") == "rules":
        nlu = state.get("nlu")
        if nlu and nlu.last_error:
            return (f'<p class="status">📏 LLM unavailable, used keyword rules<br>'
                    f'<small>{html.escape(nlu.last_error[:140])}</small></p>')
        return '<p class="status">📏 Understood by keyword rules</p>'
    return ""


def location_line(state: dict) -> str:
    loc = state.get("location")
    if not loc:
        return ""
    return f'<p class="status">📍 Real places near <b>{html.escape(loc["label"])}</b></p>'


def render_bookings() -> str:
    from tools import list_bookings
    data = list_bookings(limit=8)
    cards = []
    for a in data["appointments"]:
        when = f"{a['date'][8:]}/{a['date'][5:7]} · {a['time']}"
        tag = "real place" if a["source"] == "real" else "demo clinic"
        cards.append(f'<div class="bk clinic"><b>🩺 #{a["id"]} {html.escape(a["doctor"])}</b>'
                     f'<span>{when} · {html.escape(a["patient_name"])}</span>'
                     f'<small>{html.escape(a["reason"] or "")} · {tag}</small></div>')
    for o in data["orders"]:
        when = f"{o['delivery_date'][8:]}/{o['delivery_date'][5:7]} · {o['delivery_slot']}"
        items = ", ".join(f"{i['quantity']} {i['flower']}" for i in o["items"])
        shop = html.escape(o.get("shop") or "Petal & Stem")
        cards.append(f'<div class="bk florist"><b>💐 #{o["id"]} {html.escape(items)}</b>'
                     f'<span>{when} · Rs {o["total"]:.0f}</span><small>{shop}</small></div>')
    if not cards:
        return '<p class="status">Nothing booked yet.</p>'
    return '<div class="bookings">' + "".join(cards) + "</div>"


def render_inspector(state: dict) -> str:
    if state["llm"]:
        return ('<div class="inspector"><span class="pill">🧠 LLM brain</span>'
                f'<p class="status">{html.escape(agent.brain_name)} reasons over the tools directly.</p></div>')
    domain = state["domain"]
    if not domain:
        return ('<div class="inspector"><span class="pill">🧭 Detecting intent…</span>'
                '<p class="status">Waiting to learn whether this is the clinic or the florist.</p>'
                + understood_line(state) + location_line(state) + "</div>")
    s, fields = state["s"], FIELD_LABELS[domain]
    asking = ASKED_FIELDS.get(state["asked"] or "", [])
    rows, filled = [], 0
    for key, label in fields:
        val = fmt_value(key, s)
        if val:
            filled += 1
            rows.append(f'<div class="row"><span>{label}</span><span class="val">{html.escape(str(val))}</span></div>')
        else:
            cls = " asking" if key in asking else ""
            hint = "asking now…" if key in asking else "missing"
            rows.append(f'<div class="row{cls}"><span>{label}</span><span class="missing">{hint}</span></div>')
    pct = int(filled / len(fields) * 100)
    pill = ('<span class="pill clinic">🩺 Clinic</span>' if domain == "clinic"
            else '<span class="pill florist">💐 Florist</span>')
    status = ("✅ All details collected. Waiting for your <b>yes</b>." if state["confirming"]
              else f"{filled}/{len(fields)} details collected")
    return (f'<div class="inspector">{pill}<div class="bar"><i style="width:{pct}%"></i></div>'
            + "".join(rows) + f'<p class="status">{status}</p>' + understood_line(state)
            + location_line(state) + "</div>")


def show_logs(logs: list) -> None:
    if logs and ss.get("show_tools", True):
        with st.expander(f"🛠️ {len(logs)} tool call(s)"):
            for line in logs:
                st.code(line, language="text")


def as_markdown(text: str) -> str:
    return text.replace("\n", "  \n")


# ---------------------------------------------------------------- page
hero = st.empty()

for role, text, logs in ss.chat:
    with st.chat_message(role, avatar="🧑" if role == "user" else "✨"):
        show_logs(logs)
        st.markdown(as_markdown(text))

typed = st.chat_input("Ask for an appointment or a bouquet…")
prompt = typed or ss.pop("queued", None)

if prompt:
    ss.chat.append(("user", prompt, []))
    with st.chat_message("user", avatar="🧑"):
        st.markdown(prompt)

    logs: list[str] = []

    def on_tool(name, args, result, is_error):
        mark = "❌" if is_error else "✅"
        logs.append(f"{mark} {name}({json.dumps(args)})\n→ {result}")

    with st.chat_message("assistant", avatar="✨"):
        with st.spinner("Thinking…"):
            try:
                reply = agent.chat(prompt, on_tool=on_tool)
            except OllamaError as e:
                reply = f"⚠️ {e}"
        show_logs(logs)
        st.markdown(as_markdown(reply))
    ss.chat.append(("assistant", reply, logs))

state = brain_state()
hero.markdown(render_hero(state["domain"], (state.get("s") or {}).get("place")), unsafe_allow_html=True)

with st.sidebar:
    st.markdown("### Agent inspector")
    st.markdown(render_inspector(state), unsafe_allow_html=True)
    st.markdown("### My bookings")
    st.markdown(render_bookings(), unsafe_allow_html=True)
    st.caption("Saved in bookings.db (local SQLite). Or ask in chat: \"show my bookings\".")
    st.markdown("### Your location")
    st.text_input(LOC_LABEL, key="loc_text", on_change=set_location,
                  placeholder="e.g. Vijay Nagar, Indore", label_visibility="collapsed")
    components.html(GEO_BUTTON, height=62)
    if ss.get("loc_status"):
        st.caption(ss.loc_status)
    else:
        st.caption("Set it to see real clinics and florists near you (OpenStreetMap). Bookings stay demo-only.")
    st.markdown("### Try saying")
    for icon, text in EXAMPLES:
        st.button(f"{icon}  {text}", key=f"ex_{text}", on_click=queue, args=(text,))
    st.markdown("### Controls")
    st.button("🔄  New conversation", key="new_conv", on_click=new_conversation)
    st.toggle("Show tool calls", value=True, key="show_tools")
    st.caption(f"Brain: {agent.brain_name}")
