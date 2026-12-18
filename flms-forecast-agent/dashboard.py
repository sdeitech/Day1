"""Project monitoring and forecasting dashboard. Run: streamlit run dashboard.py"""

import json
import sqlite3

import pandas as pd
import streamlit as st

import agent
import charts
import chat
import model
import store
from agent import lakh, signed_lakh

st.set_page_config(page_title="Project forecasting agent", page_icon="📊", layout="wide")
FLAG = {"Red": "🔴 Red", "Amber": "🟠 Amber", "Green": "🟢 Green"}
STATUS = {"Delayed": "🔴 Delayed", "At risk": "🟠 At risk", "On track": "🟢 On track"}

# ---------- login: the tenant comes from the user, never from the page ----------
if "user" not in st.session_state:
    st.title("Project forecasting agent")
    st.caption("AI forecasts of cost and finish date, compared with the PM's forecast. Synthetic data for two fictional organisations.")
    with st.form("login", border=True):
        name = st.text_input("User name", placeholder="pm.alpha")
        word = st.text_input("Password", type="password")
        if st.form_submit_button("Log in", type="primary"):
            user = store.login(name, word)
            if user:
                st.session_state.user = user
                st.rerun()
            st.error("Wrong user name or password.")
    st.caption("Demo users: pm.alpha, bu.alpha, leader.alpha, pm.beta, bu.beta, leader.beta. Password: demo123.")
    st.stop()

user = st.session_state.user
tenant = store.Tenant(user["tenant"])


def stamp() -> float:
    return sum(f.stat().st_mtime for f in tenant.folder.glob("*.db"))


@st.cache_data(show_spinner=False)
def read(key: str, version: float) -> tuple[dict, dict]:
    t = store.Tenant(key)
    names = ["runs", "project_forecasts", "milestone_forecasts", "activity_forecasts", "risk_impacts", "actions", "summaries", "evaluation", "importance", "audit"]
    return t.load(), {n: t.ai_table(n) for n in names}


def card(title: str, caption: str = ""):
    box = st.container(border=True)
    box.markdown(f"**{title}**")
    if caption:
        box.caption(caption)
    return box


with st.sidebar:
    st.markdown(f"**{tenant.name()}**")
    st.caption(f"{user['name']} · {user['role']}")
    if st.button("Run the nightly check now", width="stretch", help="Trains on your organisation's completed projects and forecasts the active ones. About 15 seconds."):
        with st.spinner("The agent is checking every active project ..."):
            agent.nightly(tenant.key, log=lambda *_: None)
        st.cache_data.clear()
        st.rerun()
    if st.button("Log out", width="stretch"):
        del st.session_state["user"]
        st.rerun()
    st.caption("You can see only your own organisation's projects.")

data, ai = read(tenant.key, stamp())
if ai["runs"].empty:
    st.info("The agent has not run yet. Use **Run the nightly check now** in the sidebar.")
    st.stop()

run = ai["runs"].iloc[-1]
day = run["as_of"]
projects = data["projects"].set_index("project_id")
bus = data["bus"].set_index("bu_id")
latest = ai["project_forecasts"][(ai["project_forecasts"]["latest"] == 1) & (ai["project_forecasts"]["as_of"] == day)].copy()
latest["name"] = latest["project_id"].map(projects["name"])
latest["bu"] = latest["project_id"].map(projects["bu_id"]).map(bus["name"])
latest["pm"] = latest["project_id"].map(projects["pm"])
mine = latest[latest["pm"] == user["name"]] if user["role"] == "PM" else latest

st.title("Project monitoring and forecasting")
st.caption(f"Agent run of {day:%d %b %Y}. Approved figures and AI estimates are always shown apart. The agent cannot change approved data.")
tabs = st.tabs(["Portfolio", "Project", "PM vs AI accuracy", "Risks and actions", "Weekly summary", "Ask", "Enter PM forecast", "Baselines", "Data safety"])

# ---------- portfolio ----------
with tabs[0]:
    pick = st.segmented_control("Business unit", ["All"] + sorted(latest["bu"].unique()), default="All") or "All"
    view = latest if pick == "All" else latest[latest["bu"] == pick]
    counts = view["status"].value_counts()
    a, b, c, d = st.columns(4)
    a.metric("Total projects", len(view), border=True)
    b.metric("On track", int(counts.get("On track", 0)), border=True)
    c.metric("Delayed", int(counts.get("Delayed", 0)), border=True, help=f"AI expects the finish more than {agent.LATE_DAYS} days after the approved date.")
    d.metric("At risk", int(counts.get("At risk", 0)), border=True,
             help=f"AI expects more than {agent.AT_RISK_COST:.0%} over budget or more than {agent.AT_RISK_DAYS} days late.")
    a, b, c = st.columns(3)
    a.metric("Approved budget, all projects", lakh(view["budget"].sum()), border=True)
    b.metric("PM forecast, all projects", lakh(view["pm_final"].sum()), border=True)
    c.metric("AI forecast, all projects", lakh(view["ai_final"].sum()), f"{view['ai_final'].sum() / view['budget'].sum() - 1:+.1%} against budget", delta_color="inverse", border=True)
    with card("Budget, PM forecast and AI forecast for each project", "The pale orange line is the AI's likely range. Largest overrun first."):
        st.altair_chart(charts.portfolio(view), width="stretch")
    with card("All projects"):
        table = pd.DataFrame({
            "Project": view["name"], "BU": view["bu"], "PM": view["pm"], "Status": view["status"].map(STATUS), "Work done": view["work_done"] * 100,
            "Budget (₹ L)": view["budget"] / 1e5, "Spent (₹ L)": view["spent"] / 1e5, "PM forecast (₹ L)": view["pm_final"] / 1e5,
            "AI forecast (₹ L)": view["ai_final"] / 1e5, "AI vs budget": view["over_budget"] * 100,
            "Planned finish": view["planned_finish"].dt.date, "AI finish": view["ai_finish"].dt.date, "Days late": view["late_days"]})
        money = st.column_config.NumberColumn(format="%.1f")
        st.dataframe(table.sort_values("AI vs budget", ascending=False), hide_index=True, width="stretch",
                     column_config={"Work done": st.column_config.ProgressColumn(format="%.0f%%", min_value=0, max_value=100),
                                    "AI vs budget": st.column_config.NumberColumn(format="%+.1f%%"), "Days late": st.column_config.NumberColumn(format="%+d"),
                                    **{k: money for k in ("Budget (₹ L)", "Spent (₹ L)", "PM forecast (₹ L)", "AI forecast (₹ L)")}})

# ---------- one project ----------
with tabs[1]:
    names = latest.sort_values("over_budget", ascending=False).set_index("project_id")["name"]
    default = mine["project_id"].iloc[0] if user["role"] == "PM" and len(mine) else names.index[0]
    pid = st.selectbox("Project", names.index, index=list(names.index).index(default), format_func=lambda p: f"{names[p]} ({p})")
    row = latest.set_index("project_id").loc[pid]
    acts = ai["activity_forecasts"][(ai["activity_forecasts"]["project_id"] == pid) & (ai["activity_forecasts"]["as_of"] == day)].sort_values("seq")
    st.markdown(f"**{STATUS[row['status']]}** · BU {row['bu']} · PM {row['pm']} · baseline version {row['baseline_version']}")
    a, b, c, d = st.columns(4)
    a.metric("PM prediction", lakh(row["pm_final"]) if pd.notna(row["pm_final"]) else "None", "manual calculation", delta_color="off", delta_arrow="off", border=True)
    b.metric("AI prediction", lakh(row["ai_final"]), f"likely {lakh(row['ai_low'])} to {lakh(row['ai_high'])}", delta_color="off", delta_arrow="off", border=True)
    gap = row["ai_final"] - row["pm_final"]
    c.metric("Difference, AI minus PM", signed_lakh(gap) if pd.notna(gap) else "None", f"{gap / row['pm_final']:+.1%} of the PM estimate" if pd.notna(gap) else None,
             delta_color="off", delta_arrow="off", border=True)
    d.metric("Finish date (AI)", f"{row['ai_finish']:%d %b %Y}", f"{row['late_days']:+d} days against plan", delta_color="inverse", border=True)
    left, right = st.columns(2)
    with left, card("Budget forecast", "The black line on the AI bar is its likely range, from its errors on past projects."):
        st.altair_chart(charts.budget_bars(row), width="stretch")
    with right, card("Why the AI says this", "Facts from the data. The system does not assume the AI is right."):
        for reason in json.loads(row["reasons"]):
            st.markdown(f"- {reason}")
        if pd.notna(row["pm_final"]):
            st.caption(f"PM forecast entered on {row['pm_as_of']:%d %b %Y}. EVM formula for comparison: {lakh(row['evm_final'])}.")
    left, right = st.columns(2)
    with left, card("Spending: plan, actual and AI forecast", "The dotted line is today. The diamond is the PM's final cost and finish date."):
        spend = data["expenditures"][data["expenditures"]["activity_id"].isin(acts["activity_id"])]
        st.altair_chart(charts.spending(acts, spend, row, day), width="stretch")
    with right, card("PM and AI forecast over the last weeks", "Earlier AI points are recomputed with tonight's model."):
        history = ai["project_forecasts"][(ai["project_forecasts"]["project_id"] == pid) & (ai["project_forecasts"]["as_of"] == day)]
        st.altair_chart(charts.forecast_history(history, data["pm_forecasts"][data["pm_forecasts"]["project_id"] == pid], row["budget"]), width="stretch")
    with card("Milestones", "AI forecast = money spent + AI estimate of each unfinished activity, added up."):
        ms = ai["milestone_forecasts"][(ai["milestone_forecasts"]["project_id"] == pid) & (ai["milestone_forecasts"]["as_of"] == day)].sort_values("seq")
        st.dataframe(pd.DataFrame({
            "Milestone": ms["name"], "Planned budget (₹ L)": ms["planned_cost"] / 1e5, "Spent (₹ L)": ms["spent"] / 1e5, "AI forecast (₹ L)": ms["ai_final"] / 1e5,
            "Progress": ms["progress"] * 100, "Planned end": ms["planned_end"].dt.date, "AI end": ms["ai_end"].dt.date,
            "Days late": (ms["ai_end"] - ms["planned_end"]).dt.days}), hide_index=True, width="stretch",
            column_config={"Progress": st.column_config.ProgressColumn(format="%.0f%%", min_value=0, max_value=100),
                           **{k: st.column_config.NumberColumn(format="%.1f") for k in ("Planned budget (₹ L)", "Spent (₹ L)", "AI forecast (₹ L)")}})
    with card("Activities: planned against actual"):
        state = acts["actual_end"].dt.strftime("%d %b %Y").where(acts["actual_end"].notna(), acts["actual_start"].notna().map({True: "In progress", False: "Not started"}))
        st.dataframe(pd.DataFrame({
            "Activity": acts["name"], "Responsible": acts["responsible"], "Planned completion": acts["planned_end"].dt.strftime("%d %b %Y"),
            "Actual completion": state, "AI expects": acts["ai_end"].dt.strftime("%d %b %Y").where(acts["actual_end"].isna(), "-"),
            "Status": acts["ai_status"], "Progress": acts["progress"] * 100, "Planned cost (₹ L)": acts["planned_cost"] / 1e5,
            "Spent (₹ L)": acts["spent"] / 1e5, "AI forecast (₹ L)": acts["ai_final"] / 1e5}), hide_index=True, width="stretch", height=420,
            column_config={"Progress": st.column_config.ProgressColumn(format="%.0f%%", min_value=0, max_value=100),
                           **{k: st.column_config.NumberColumn(format="%.1f") for k in ("Planned cost (₹ L)", "Spent (₹ L)", "AI forecast (₹ L)")}})
        st.altair_chart(charts.gantt(acts, day), width="stretch")

# ---------- accuracy ----------
with tabs[2]:
    table, s = ai["evaluation"], json.loads(run["scores"])
    st.markdown(f"To see who is more accurate, both forecasts are compared with the **real final cost** of **{table['project_id'].nunique()} completed projects** "
                f"that the AI did not learn from, at the **same {len(table)} monthly checkpoints** where the PM made a forecast.")
    st.latex(r"\text{Forecast error} = \frac{|\text{Predicted} - \text{Actual}|}{\text{Actual}} \times 100")
    a, b, c, d = st.columns(4)
    a.metric("AI average error", f"{s['AI forecast']['Average error']:.1%}", f"PM {s['PM forecast']['Average error']:.1%}", delta_color="off", delta_arrow="off", border=True)
    b.metric("AI closer than the PM", f"{((table['ai_final'] - table['actual_final']).abs() < (table['pm_final'] - table['actual_final']).abs()).mean():.0%}",
             "of checkpoints", delta_color="off", delta_arrow="off", border=True)
    c.metric("AI finish date error", f"{s['AI forecast']['Finish error (days)']:.0f} days", f"PM {s['PM forecast']['Finish error (days)']:.0f} days",
             delta_color="off", delta_arrow="off", border=True)
    inside = ((table["actual_final"] >= table["ai_low"]) & (table["actual_final"] <= table["ai_high"])).mean()
    d.metric("Real cost inside the AI range", f"{inside:.0%}", "aim: 80%", delta_color="off", delta_arrow="off", border=True)
    left, right = st.columns(2)
    with left, card("Average error of each method", "Budget as planned assumes nothing changes. The EVM formula is AC + (BAC − EV) / CPI."):
        st.altair_chart(charts.methods({k: v["Average error"] for k, v in s.items()}, "AI forecast", ".1%"), width="stretch")
    with right, card("Bias: over or under the real cost", "Negative means the forecast was too low on average."):
        st.altair_chart(charts.methods({k: abs(v["Bias"]) for k, v in s.items()}, "AI forecast", ".1%"), width="stretch")
        st.caption(" · ".join(f"{k}: {v['Bias']:+.1%}" for k, v in s.items()))
    left, right = st.columns(2)
    with left, card("Error by stage of the project", "Early forecasts are harder for everyone."):
        st.altair_chart(charts.by_stage(table), width="stretch")
    with right, card("Real final cost against forecast", "On the dashed line the forecast is exact."):
        st.altair_chart(charts.actual_vs_forecast(table), width="stretch")
    left, right = st.columns(2)
    with left, card("How the model was chosen and tested"):
        checks = json.loads(run["checks"])
        st.markdown(f"""
- **Split by date:** {run['train']} oldest completed projects to train, the next {run['validate']} to choose the model, the newest {run['test']} to test.
- **Cost model:** {run['cost_model']}. Validation error: {', '.join(f"{k} {v:.1%}" for k, v in checks['cost'].items())}.
- **Finish date model:** {run['finish_model']}. Validation error: {', '.join(f"{k} {v:.0f} days" for k, v in checks['days'].items())}.
- **Level:** each unfinished activity gets a forecast; activities add up to milestones and the project (option C).
- **Training rows:** {run['rows']:,} activity snapshots, one for each monthly checkpoint.
- Tonight's model is trained again on all {run['train'] + run['validate'] + run['test']} completed projects of this organisation only.""")
    with right, card("Which inputs matter most to the cost model", "How much the error grows when one input is shuffled."):
        st.altair_chart(charts.importance(ai["importance"], model.FEATURE_NAMES), width="stretch")

# ---------- risks and actions ----------
with tabs[3]:
    focus = st.selectbox("Project ", ["All projects"] + list(names.index), format_func=lambda p: p if p == "All projects" else f"{names[p]} ({p})")
    risks = ai["risk_impacts"][ai["risk_impacts"]["as_of"] == day].assign(project=lambda d: d["project_id"].map(projects["name"]))
    if focus != "All projects":
        risks = risks[risks["project_id"] == focus]
    with card("Each risk in days and money", "If it happens: the activity takes longer, pushed through the plan. Expected = probability × that."):
        if risks.empty:
            st.info("No open risks.")
        else:
            st.dataframe(pd.DataFrame({
                "Risk": risks["description"], "Project": risks["project"], "Activity": risks["activity"], "Probability": risks["probability"] * 100,
                "If it happens: days": risks["if_days"], "If it happens (₹ L)": risks["if_cost"] / 1e5, "Expected days": risks["expected_days"],
                "Expected (₹ L)": risks["expected_cost"] / 1e5, "Mitigation": risks["mitigation"]}).sort_values("Expected (₹ L)", ascending=False),
                hide_index=True, width="stretch", column_config={"Probability": st.column_config.NumberColumn(format="%.0f%%"),
                                                                "Expected days": st.column_config.NumberColumn(format="%.1f"),
                                                                **{k: st.column_config.NumberColumn(format="%.2f") for k in ("If it happens (₹ L)", "Expected (₹ L)")}})
            st.altair_chart(charts.risk_bars(risks.sort_values("expected_cost", ascending=False).head(15)), width="stretch")
            st.caption("0 days means the activity has spare time: the delay would not move the project's finish date.")
    st.subheader("Corrective actions")
    st.caption("The agent suggests; the project's PM accepts, edits or rejects. A decision is recorded, and approved data is not changed.")
    todo = ai["actions"] if focus == "All projects" else ai["actions"][ai["actions"]["project_id"] == focus]
    todo = todo[todo["project_id"].isin(latest["project_id"])]
    for x in todo.sort_values(["status", "project_id"], ascending=[False, True]).itertuples():
        owner = projects.loc[x.project_id, "pm"]
        with st.container(border=True):
            st.markdown(f"**{x.final_text or x.text}** · {projects.loc[x.project_id, 'name']} · *{x.status}*" + (f" by {x.decided_by}" if x.decided_by else ""))
            st.caption(f"Why: {x.reason} Effect: {x.effect}")
            if user["name"] == owner and x.status == "Suggested":
                one, two, three, _ = st.columns([1, 1, 1, 4])
                if one.button("Accept", key=f"ok-{x.action_id}"):
                    agent.decide(tenant, x.action_id, "Accepted", user)
                    st.cache_data.clear()
                    st.rerun()
                if three.button("Reject", key=f"no-{x.action_id}"):
                    agent.decide(tenant, x.action_id, "Rejected", user)
                    st.cache_data.clear()
                    st.rerun()
                with two.popover("Edit"):
                    text = st.text_area("Your version", x.text, key=f"text-{x.action_id}")
                    if st.button("Save", key=f"save-{x.action_id}"):
                        agent.decide(tenant, x.action_id, "Edited", user, text)
                        st.cache_data.clear()
                        st.rerun()
            elif x.status == "Suggested":
                st.caption(f"Only the PM of this project ({owner}) can decide.")

# ---------- weekly summary ----------
with tabs[4]:
    notes = ai["summaries"][ai["summaries"]["as_of"] == day]
    st.dataframe(pd.DataFrame({"BU": notes["bu"], "BU head": notes["head"], "Red": notes["red"], "Amber": notes["amber"], "Green": notes["green"]}),
                 hide_index=True, width="stretch")
    own = notes[notes["head"] == user["name"]]
    bu_pick = st.selectbox("Summary for", notes["bu"], index=int(own.index[0] - notes.index[0]) if len(own) else 0)
    note = notes[notes["bu"] == bu_pick].iloc[0]
    with st.container(border=True):
        st.markdown(note["text"])
    st.download_button("Download this summary", note["text"], f"{day:%Y-%m-%d}-{bu_pick.lower()}.md", "text/markdown")
    st.caption(f"The agent also saves every summary in data/tenants/{tenant.key}/outbox/. In real use it would be emailed every Monday.")

# ---------- ask ----------
with tabs[5]:
    st.caption("Answers come only from your organisation's project data and the agent's latest run.")
    examples = [f"Why is {names.iloc[0]} late?", f"Why is {names.index[0]} over budget?", f"What are the risks of {names.index[0]}?",
                f"What should the PM do on {names.index[0]}?", "Which projects are red?"]
    cols = st.columns(len(examples))
    asked = next((q for q, c in zip(examples, cols) if c.button(q, key=f"q-{q}", width="stretch")), None)
    st.session_state.setdefault("talk", [])
    typed = st.chat_input("Ask about a project, for example: Why is P008 late?")
    question = typed or asked
    if question:
        st.session_state.talk.append((question, chat.answer(tenant, question)))
    for q, answer in reversed(st.session_state.talk[-6:]):
        with st.chat_message("user"):
            st.markdown(q)
        with st.chat_message("assistant"):
            st.markdown(answer)

# ---------- PM forecast ----------
with tabs[6]:
    if user["role"] != "PM":
        st.info("Only a PM can enter a forecast. Log in as pm.alpha or pm.beta to try it.")
    elif mine.empty:
        st.info("You have no active projects.")
    else:
        own_names = mine.set_index("project_id")["name"]
        choice = st.selectbox("Your project", own_names.index, format_func=lambda p: f"{own_names[p]} ({p})")
        r = latest.set_index("project_id").loc[choice]
        last = data["pm_forecasts"][data["pm_forecasts"]["project_id"] == choice].sort_values("as_of")
        last = last.iloc[-1] if len(last) else None
        if last is not None:
            st.caption(f"Filled in from your last forecast of {last['as_of']:%d %b %Y}, with today's expenditure. Change any number.")
        with st.form("pm-forecast"):
            st.markdown("**Your calculation of the final cost**")
            a, b = st.columns(2)
            current = a.number_input("Current expenditure (₹)", value=int(r["spent"]), step=10_000, help="From the expenditure records.")
            remaining = b.number_input("Remaining estimated cost (₹)", value=int(last["remaining_cost"] if last is not None else max(r["budget"] - r["spent"], 0)), step=10_000, min_value=0)
            extra = a.number_input("Additional expected cost (₹)", value=int(last["additional_cost"]) if last is not None else 0, step=10_000, min_value=0)
            delay = b.number_input("Expected delay cost (₹)", value=int(last["delay_cost"]) if last is not None else 0, step=10_000, min_value=0)
            finish = a.date_input("Expected finish date", last["forecast_finish"] if last is not None else r["planned_finish"])
            note = b.text_input("Note", "")
            if st.form_submit_button("Save my forecast", type="primary"):
                tenant.save_pm_forecast({"project_id": choice, "as_of": day, "entered_by": user["name"], "current_expenditure": current,
                                         "remaining_cost": remaining, "additional_cost": extra, "delay_cost": delay,
                                         "final_forecast": current + remaining + extra + delay, "forecast_finish": finish, "note": note or "Entered in the dashboard"})
                st.cache_data.clear()
                st.success(f"Saved: {lakh(current + remaining + extra + delay)}. It is stored as your forecast; the AI forecast stays separate.")
        total = current + remaining + extra + delay
        a, b, c = st.columns(3)
        a.metric("Your forecast", lakh(total), border=True)
        b.metric("AI forecast tonight", lakh(r["ai_final"]), f"likely {lakh(r['ai_low'])} to {lakh(r['ai_high'])}", delta_color="off", delta_arrow="off", border=True)
        c.metric("Difference, AI minus you", signed_lakh(r["ai_final"] - total), f"{(r['ai_final'] - total) / total:+.1%} of your estimate", delta_color="off", delta_arrow="off", border=True)
        st.caption("Who was right is decided later, against the real final cost. Both forecasts are kept for that.")

# ---------- baselines ----------
with tabs[7]:
    st.markdown("The approved baseline (budget and finish date) **cannot be changed**. An approved change is saved as a new version, and the old one stays.")
    revised = data["baselines"].groupby("project_id")["version"].max()
    order = sorted(names.index, key=lambda p: -revised.get(p, 1))  # projects with a revision first
    pid_b = st.selectbox("Project  ", order, format_func=lambda p: f"{names[p]} ({p})" + (" · revised" if revised.get(p, 1) > 1 else ""))
    versions = data["baselines"][data["baselines"]["project_id"] == pid_b]
    st.dataframe(pd.DataFrame({"Version": versions["version"], "Budget (₹ L)": versions["budget"] / 1e5, "Planned finish": versions["planned_finish"].dt.date,
                               "Approved by": versions["approved_by"], "Approved on": versions["approved_on"].dt.date, "Reason": versions["reason"]}),
                 hide_index=True, width="stretch", column_config={"Budget (₹ L)": st.column_config.NumberColumn(format="%.1f")})
    st.caption(f"{int((revised > 1).sum())} of {len(revised)} projects have an approved revision.")
    if st.button("Try to change the original budget"):
        try:
            with sqlite3.connect(tenant.folder / "approved.db") as db:
                db.execute("UPDATE baselines SET budget = budget + 1 WHERE project_id = ? AND version = 1", (pid_b,))
        except sqlite3.DatabaseError as error:
            st.error(f"Refused by the database: {error}")

# ---------- data safety ----------
with tabs[8]:
    st.markdown(f"""
- **One database per organisation.** You are logged in to **{tenant.name()}**. The app opens only `data/tenants/{tenant.key}/`, chosen from your login, never from the page.
- **The agent reads approved data read-only.** `approved.db` is opened with `mode=ro`, so the agent cannot change budgets, costs or PM forecasts.
- **AI numbers are kept apart.** Every AI forecast, risk impact, suggestion and summary is in `ai.db`, and is labelled as an estimate on screen.
- **Each organisation's model learns only from its own projects.** No data is shared between organisations.
- **Baselines are locked** by the database itself (see the Baselines tab).
- **Numbers are calculated, not written by a language model.** Spending, variance and dates are plain calculations; the AI part is a trained model with a measured error.
- **Passwords** are stored as salted PBKDF2 hashes. The demo password is for this demo only.""")
    with card("Activity log", "Every nightly run and every PM decision."):
        st.dataframe(ai["audit"].sort_values("at", ascending=False), hide_index=True, width="stretch", height=260)
