import html
from decimal import Decimal
import pandas as pd
import streamlit as st
import engine, llm

st.set_page_config(page_title="Explainable Supplier Recommendation", page_icon="💊", layout="wide")
st.markdown("""<style>.block-container{padding-top:3.2rem}
.hero{background:linear-gradient(100deg,#083d32,#0b6b50);color:#fff;padding:20px 24px;border-radius:8px;margin-bottom:12px}
.hero b{font-size:25px}.hero div{opacity:.9;margin-top:4px}</style>
<div class="hero"><b>💊 Explainable Pharmacy Supplier Recommendation</b>
<div>97,500 prescriptions a year. Three suppliers quoted. Every number and claim is traceable to evidence.</div></div>""", unsafe_allow_html=True)

with st.sidebar:
    st.header("Supplier selection setup")
    st.subheader("Mandatory requirements")
    access = st.slider("Minimum network access (%)", 85.0, 100.0, 95.0, 0.5)
    accuracy = st.slider("Minimum claims accuracy (%)", 98.0, 100.0, 99.0, 0.1)
    st.subheader("Trust test")
    tamper = st.toggle("Simulate tampering with EV-02", help="Alters the supplier quotes in memory. The file is not changed.")
    st.caption(f"LLM: Claude Code CLI, model: {llm.MODEL}")
    st.caption("All data is synthetic. Suppliers are fictional.")

evidence = engine.load("EV-02" if tamper else None)

def show_evidence():
    st.subheader("Evidence register")
    st.caption("Only authorised sources whose SHA-256 hash matches the register can be used.")
    st.dataframe(pd.DataFrame([{"ID": e["id"], "Source": e["title"], "Owner": e["owner"], "File": e["file"],
        "Status": ("✅ " if e["status"] == "verified" else "⛔ ") + e["status"]} for e in evidence.values()]), hide_index=True)
    ev = st.selectbox("Open a source", list(evidence), format_func=lambda i: f"{i}: {evidence[i]['title']}")
    st.code(f"expected {evidence[ev]['sha256']}\nactual   {evidence[ev]['actual_sha256']}\n\n{evidence[ev]['text']}", language=None)

try:
    values, official = engine.compute(evidence)
except engine.EvidenceError as e:
    st.error(f"No recommendation: {e}", icon="⛔")
    show_evidence()
    st.stop()

policy = {**official, "min_access_pct": f"{access:g}", "min_accuracy_pct": f"{accuracy:g}"}
what_if = any(Decimal(policy[k]) != Decimal(official[k]) for k in ("min_access_pct", "min_accuracy_pct"))
pick, failures = engine.select(values, policy)
money = lambda s, k: engine.fmt(values[s][k], engine.METRICS[k][1])
qualified = [s for s in values if not failures[s]]
if what_if:
    st.warning(f"What-if mode: the approved policy [EV-04] is {official['min_access_pct']}% access and {official['min_accuracy_pct']}% accuracy.")

for col, (label, value) in zip(st.columns(4), [("Recommended supplier", pick or "None"),
        ("Qualified / disqualified", f"{len(qualified)} / {len(values) - len(qualified)}"),
        ("Net annual cost", money(pick, "net_cost") if pick else "n/a"),
        (f"Savings vs {official['incumbent']}", money(pick, "savings") if pick else "n/a")]):
    col.metric(label, value)

t1, t2, t3, t4, t5 = st.tabs(["🏆 Recommendation", "🧮 Computed figures", "🤖 AI narrative", "🔎 Test a claim", "📁 Evidence"])

with t1:
    st.subheader("Why this recommendation?")
    if pick:
        st.success(f"**{pick}** has the lowest net cost among suppliers that meet every requirement.")
    else:
        st.error("No supplier meets every requirement.")
    st.dataframe(pd.DataFrame([{"Supplier": s, "Net cost": money(s, "net_cost"), "Network access": float(m["access"]),
        "Claims accuracy": money(s, "accuracy"), "Result": "🏆 Recommended" if s == pick else "Qualified" if s in qualified else "Disqualified",
        "Reason": "; ".join(failures[s]) or ("Lowest qualified net cost" if s == pick else "Higher net cost than the recommended supplier")}
        for s, m in sorted(values.items(), key=lambda x: x[1]["net_cost"])]), hide_index=True,
        column_config={"Network access": st.column_config.ProgressColumn(format="%.2f%%", min_value=0, max_value=100)})
    st.caption("Decision made by code, not by the LLM. Sources: EV-01, EV-02, EV-03, EV-04.")

with t2:
    st.subheader("Computed figures")
    st.caption("Calculated by Python from the evidence files. The LLM never calculates these.")
    st.dataframe(pd.DataFrame([{"Metric": m[0].capitalize(), **{s: money(s, k) for s in values}} for k, m in engine.METRICS.items()]), hide_index=True)
    st.markdown("**Trace a number**")
    a, b = st.columns(2)
    s = a.selectbox("Supplier", list(values), index=list(values).index(pick) if pick else 0)
    k = b.selectbox("Metric", list(engine.METRICS), index=3, format_func=lambda x: engine.METRICS[x][0].capitalize())
    st.info(f"**{s} {engine.METRICS[k][0]} = {money(s, k).replace('$', chr(92) + '$')}**\n\nFormula: {engine.METRICS[k][2]}\n\nSources: "
            + ", ".join(f"{e} ({evidence[e]['file']})" for e in engine.METRICS[k][3]))

def show(result):
    text = html.escape(result["claim"]).replace("$", "&#36;")
    reason = html.escape(result["reason"]).replace("$", "&#36;")
    (st.success if result["accepted"] else st.error)(f"{text}\n\n{reason}", icon="✅" if result["accepted"] else "⛔")

with t3:
    st.subheader("AI narrative with claim gate")
    st.caption("Claude writes the claims. Code then checks each one against the evidence and computed figures.")
    planted = st.checkbox("Add 4 planted bad claims to test the gate", value=True)
    if st.button("Generate with Claude", type="primary", disabled=not pick):
        st.session_state.pop("draft", None)
        with st.spinner("Claude is writing..."):
            try:
                st.session_state.draft = (pick, "Live Claude output", llm.write_claims(values, pick))
            except Exception as e:
                st.warning(f"Live AI unavailable ({e}). Showing the scripted draft instead.")
                st.session_state.draft = (pick, "Scripted draft, not AI", engine.draft(values, pick)[:4])
    saved = st.session_state.get("draft")
    if saved and saved[0] == pick:
        st.markdown(f"**Source: {saved[1]}**" + (" + 4 planted bad claims" if planted else ""))
        results = [engine.check(c, evidence, values) for c in saved[2] + (engine.draft(values, pick)[4:] if planted else [])]
        left, right = st.columns(2)
        for col, ok, title in ((left, True, "Accepted"), (right, False, "Rejected")):
            with col:
                group = [r for r in results if r["accepted"] == ok]
                st.markdown(f"#### {title} ({len(group)})")
                for r in group:
                    show(r)

with t4:
    st.subheader("Try to fool the system")
    st.caption("Use: Supplier has the lowest/highest metric [EV-..], or: Supplier metric is value [EV-..]. Anything else is rejected.")
    claim = st.text_input("Claim", "Cedar Health is the best company [EV-03]")
    if claim:
        show(engine.check(claim, evidence, values))

with t5:
    show_evidence()
