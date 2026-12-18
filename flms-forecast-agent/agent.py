"""The nightly agent. For each tenant, on its own data only:

1. read the approved data (read-only)
2. choose, test and train the forecasting model on the tenant's completed projects
3. forecast every active project: final cost with a range, finish date, milestone and activity detail
4. turn each risk into days and money
5. suggest corrective actions for the PM to accept, edit or reject
6. write a red/amber/green summary for each BU head

Everything is written to ai.db. Nothing in approved.db is changed.
Run: python agent.py            (all tenants)
     python agent.py alpha      (one tenant)
"""

import json
import sqlite3
import sys
from datetime import datetime, timedelta

import numpy as np
import pandas as pd

import model
import store

LATE_DAYS, AT_RISK_DAYS, AT_RISK_COST, RED_COST = 30, 10, 0.05, 0.10
HISTORY_WEEKS = 8


def lakh(x: float) -> str:
    return f"₹{x / 100_000:,.1f} L"


def signed_lakh(x: float) -> str:
    return ("+" if x >= 0 else "−") + lakh(abs(x))


def status(over: float, late: int) -> tuple[str, str]:
    """Same rule for every project, written out so anyone can check it."""
    if late > LATE_DAYS or over > RED_COST:
        return ("Delayed" if late > LATE_DAYS else "At risk"), "Red"
    if over > AT_RISK_COST or late > AT_RISK_DAYS:
        return "At risk", "Amber"
    return "On track", "Green"


def activity_status(r, day) -> str:
    if r.finished:
        return "On track" if r.actual_end <= r.planned_end else "Delayed"
    if r.started:
        return "Delayed" if day > r.planned_end else ("At risk" if r.ai_end > r.planned_end + timedelta(days=3) else "On track")
    return "Late start" if day > r.planned_start else "Pending"


def reasons(result: dict, pm: pd.Series | None, type_overrun: dict, history_count: int) -> list[str]:
    """Plain facts behind the forecast. Each one comes from the data, not from the model's inside."""
    a, s, out = result["activities"], result["summary"], []
    if s["spent"]:
        cpi = s["cpi"]
        if cpi < 0.97:
            out.append(f"Work done so far cost {1 / cpi - 1:.0%} more than planned for that work (CPI {cpi:.2f}).")
        elif cpi > 1.03:
            out.append(f"Work done so far cost {1 - 1 / cpi:.0%} less than planned for that work (CPI {cpi:.2f}).")
    late = a[(a["finished"] & (a["actual_end"] > a["planned_end"])) | (a["started"] & ~a["finished"] & (a["ai_end"] > a["planned_end"]))].copy()
    if late.empty:  # nothing is late yet, so show what is expected to be late
        late = a[~a["started"] & (a["ai_end"] > a["planned_end"] + timedelta(days=7))].copy()
    if len(late):
        late["days"] = np.where(late["finished"], (late["actual_end"] - late["planned_end"]).dt.days, (late["ai_end"] - late["planned_end"]).dt.days)
        top = late.sort_values("days", ascending=False).head(2)
        out.append("Behind schedule: " + "; ".join(f"{r.name} by about {int(r.days)} days" + ("" if r.finished else " (expected)") for r in top.itertuples()) + ".")
    open_ = a[~a["finished"]].assign(extra=lambda d: d["ai_final"] - d["planned_cost"]).sort_values("extra", ascending=False)
    top = open_[open_["extra"] > 0.02 * open_["planned_cost"]].head(2)
    if len(top):
        out.append("Expected to cost more than planned: " + "; ".join(f"{r.name} (+{lakh(r.extra)})" for r in top.itertuples()) + ".")
        kind = top.iloc[0]["type"]
        if type_overrun.get(kind, 0) > 0.03:
            out.append(f"In this organisation's {history_count} completed projects, {kind} work cost {type_overrun[kind]:.0%} more than planned on average.")
    if pm is not None:
        ai_left = result["ai_final"] - s["spent"]
        pm_left = pm["final_forecast"] - pm["current_expenditure"]
        if abs(ai_left - pm_left) > 0.01 * s["budget"]:
            out.append(f"The PM expects the remaining work to cost {lakh(pm_left)}; the AI expects {lakh(ai_left)}, from this project's spending so far and past projects.")
    return out or ["Spending and progress are close to the plan."]


def one_project(built: dict, pid: str, day: pd.Timestamp) -> dict:
    bundle = built["bundles"][pid]
    a = model.state(bundle, day)
    rows, summary = model.features(a, bundle, day)
    result = model.forecast(built["models"], a, rows, summary, day)
    base, original = model.baseline_on(bundle, day), bundle["versions"].iloc[0]
    pm_rows = bundle["pm"][bundle["pm"]["as_of"] <= day]
    pm = pm_rows.iloc[-1] if len(pm_rows) else None
    spread = built["ranges"][model.stage(summary["earned"] / summary["budget"])]
    over = result["ai_final"] / base["budget"] - 1
    late = (result["ai_finish"] - base["planned_finish"]).days
    health, rag = status(over, late)
    result.update({
        "row": {"as_of": day, "project_id": pid, "spent": summary["spent"], "work_done": summary["earned"] / summary["budget"],
                "original_budget": original["budget"], "budget": base["budget"], "baseline_version": int(base["version"]),
                "planned_finish": base["planned_finish"], "ai_final": result["ai_final"],
                "ai_low": result["ai_final"] * np.exp(spread["cost"][0]), "ai_high": result["ai_final"] * np.exp(spread["cost"][1]),
                "ai_finish": result["ai_finish"], "low_finish": result["ai_finish"] + timedelta(days=spread["days"][0]),
                "high_finish": result["ai_finish"] + timedelta(days=spread["days"][1]), "evm_final": result["evm_final"],
                "pm_final": None if pm is None else pm["final_forecast"], "pm_finish": None if pm is None else pm["forecast_finish"],
                "pm_as_of": None if pm is None else pm["as_of"], "over_budget": over, "late_days": late, "status": health, "rag": rag,
                "model": f"{built['models']['cost_family']} / {built['models']['days_family']}"},
        "pm": pm, "rows": rows})
    return result


def risk_impacts(result: dict, risks: pd.DataFrame, day: pd.Timestamp) -> list[dict]:
    a = result["activities"]
    _, base_end = model.schedule(a, day, result["days_ratio"])
    finish = max(base_end.values())
    out = []
    for r in risks.itertuples():
        act = a[a["activity_id"] == r.activity_id].iloc[0]
        if act["finished"]:
            continue
        _, end = model.schedule(a, day, result["days_ratio"], {r.activity_id: r.impact_days})
        days = (max(end.values()) - finish).days
        cost = r.impact_days * act["planned_cost"] / act["planned_days"] + r.direct_cost
        out.append({"as_of": day, "risk_id": r.risk_id, "project_id": r.project_id, "description": r.description, "activity": act["name"],
                    "probability": r.probability, "impact_days": r.impact_days, "if_days": days, "if_cost": cost,
                    "expected_days": r.probability * days, "expected_cost": r.probability * cost, "mitigation": r.mitigation, "owner": r.owner})
    return out


def actions(result: dict, impacts: list[dict], day: pd.Timestamp) -> list[dict]:
    """Rule-based suggestions with a rough effect. The PM decides; the agent never acts on its own."""
    a, row, out = result["activities"], result["row"], []
    pid = row["project_id"]
    _, base_end = model.schedule(a, day, result["days_ratio"])
    finish = max(base_end.values())
    for r in a[a["started"] & ~a["finished"]].itertuples():
        late = (r.ai_end - r.planned_end).days
        _, end = model.schedule(a, day, result["days_ratio"], {r.activity_id: 7})
        critical = max(end.values()) > finish
        if late > 7 and critical:
            left = max((r.ai_end - day).days, 1)
            out.append({"key": f"{pid}-staff-{r.activity_id}", "text": f"Add one more person to {r.name} for the next two weeks",
                        "reason": f"{r.name} is expected to end {late} days late and it delays the whole project.",
                        "effect": f"About {max(1, round(min(late, left * 0.2, 10)))} days earlier, for about {lakh(r.planned_cost / r.planned_days * 14 * 0.3)} extra cost (rough estimate)."})
        spent_ratio = r.spent / r.planned_cost
        if spent_ratio > r.progress + 0.15 and r.progress < 0.95:
            out.append({"key": f"{pid}-scope-{r.activity_id}", "text": f"Review the remaining scope and rates of {r.name} with the team",
                        "reason": f"{spent_ratio:.0%} of its budget is spent, but only {r.progress:.0%} of the work is reported done.",
                        "effect": f"Could save up to {lakh(max(r.ai_final - r.planned_cost, 0) * 0.5)} (rough estimate)."})
    for risk in impacts:
        if risk["expected_cost"] > 0.01 * row["budget"] or risk["expected_days"] >= 3:
            out.append({"key": f"{pid}-risk-{risk['risk_id']}", "text": f"{risk['mitigation']} ({risk['description'].lower()})",
                        "reason": f"Probability {risk['probability']:.0%}; if it happens: {risk['if_days']} days and {lakh(risk['if_cost'])}.",
                        "effect": f"Avoids about {risk['expected_days']:.0f} days and {lakh(risk['expected_cost'])} on average."})
    if row["over_budget"] > 0.05:
        out.append({"key": f"{pid}-budget", "text": "Ask the BU head for a budget review now, before the gap grows",
                    "reason": f"The AI forecast is {row['over_budget']:.0%} above the approved budget.",
                    "effect": "No direct saving. It gives an early, honest decision."})
    return [dict(o, project_id=pid) for o in out]


def summaries(day: pd.Timestamp, forecasts: pd.DataFrame, data: dict, why: dict) -> list[dict]:
    out = []
    projects = data["projects"].set_index("project_id")
    for bu in data["bus"].itertuples():
        mine = forecasts[forecasts["project_id"].map(projects["bu_id"]) == bu.bu_id]
        counts = mine["rag"].value_counts()
        lines = [f"### Weekly project summary: {bu.name}", "", f"To: {bu.head}  ", f"Week ending {day:%d %b %Y}. Prepared by the forecasting agent.", "",
                 f"**{len(mine)} active projects: {counts.get('Red', 0)} red, {counts.get('Amber', 0)} amber, {counts.get('Green', 0)} green.**", ""]
        for colour in ("Red", "Amber"):
            part = mine[mine["rag"] == colour].sort_values("over_budget", ascending=False)
            if len(part):
                lines.append(f"**{colour}**")
                for r in part.itertuples():
                    p = projects.loc[r.project_id]
                    lines.append(f"- **{p['name']}** (PM {p['pm']}): AI forecast {lakh(r.ai_final)} against a budget of {lakh(r.budget)} "
                                 f"({r.over_budget:+.0%}); finish {r.ai_finish:%d %b %Y} ({r.late_days:+d} days). {why[r.project_id][0]}")
                lines.append("")
        green = mine[mine["rag"] == "Green"]
        if len(green):
            lines += ["**Green**", "", ", ".join(projects.loc[green["project_id"], "name"]), ""]
        lines.append("AI forecasts are estimates, not approved figures. The PM forecast and the approved budget are unchanged.")
        out.append({"as_of": day, "bu_id": bu.bu_id, "bu": bu.name, "head": bu.head, "red": int(counts.get("Red", 0)),
                    "amber": int(counts.get("Amber", 0)), "green": int(counts.get("Green", 0)), "text": "\n".join(lines)})
    return out


def write(tenant: store.Tenant, day: pd.Timestamp, tables: dict, new_actions: list[dict], run: dict) -> None:
    with tenant.ai() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS actions (action_id TEXT PRIMARY KEY, project_id TEXT, first_seen TEXT, last_seen TEXT,
                      text TEXT, reason TEXT, effect TEXT, status TEXT, final_text TEXT, decided_by TEXT, decided_at TEXT)""")
        db.execute("CREATE TABLE IF NOT EXISTS audit (at TEXT, who TEXT, what TEXT)")
        for name, frame in tables.items():
            exists = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()
            if exists and name in ("evaluation", "importance"):
                db.execute(f"DELETE FROM {name}")
            elif exists:
                db.execute(f"DELETE FROM {name} WHERE as_of = ?", (f"{day:%Y-%m-%d}",))
            store.plain(frame).to_sql(name, db, if_exists="append", index=False)
        for o in new_actions:  # a new night keeps the PM's earlier decision
            db.execute("""INSERT INTO actions VALUES (?, ?, ?, ?, ?, ?, ?, 'Suggested', NULL, NULL, NULL)
                          ON CONFLICT(action_id) DO UPDATE SET last_seen=excluded.last_seen, reason=excluded.reason, effect=excluded.effect""",
                       (o["key"], o["project_id"], f"{day:%Y-%m-%d}", f"{day:%Y-%m-%d}", o["text"], o["reason"], o["effect"]))
        db.execute("INSERT INTO audit VALUES (?, ?, ?)", (datetime.now().isoformat(timespec="seconds"), "agent", f"Nightly run for {day:%d %b %Y}: {run['note']}"))


def decide(tenant: store.Tenant, action_id: str, decision: str, user: dict, text: str | None = None) -> None:
    """The PM accepts, edits or rejects a suggestion. Only the decision is stored; approved data is not touched."""
    assert decision in ("Accepted", "Edited", "Rejected", "Suggested")
    with tenant.ai() as db:
        db.execute("UPDATE actions SET status=?, final_text=?, decided_by=?, decided_at=? WHERE action_id=?",
                   (decision, text, user["name"], datetime.now().strftime("%Y-%m-%d"), action_id))
        db.execute("INSERT INTO audit VALUES (?, ?, ?)", (datetime.now().isoformat(timespec="seconds"), user["name"], f"{decision}: {action_id}"))


def nightly(key: str, day=store.TODAY, log=print) -> dict:
    tenant = store.Tenant(key)
    day = pd.Timestamp(day)
    log(f"{tenant.name()}: reading approved data (read-only) ...")
    data = tenant.load()
    built = model.build(data, log)
    active = data["projects"][data["projects"]["status"] == "Active"]
    log(f"  forecasting {len(active)} active projects")
    project_rows, milestone_rows, activity_rows, risk_rows, all_actions, why = [], [], [], [], [], {}
    history_count = len(built["split"]["train"]) + len(built["split"]["validate"]) + len(built["split"]["test"])
    for p in active.itertuples():
        for weeks in range(HISTORY_WEEKS, -1, -1):  # earlier weeks give the trend line; recomputed with tonight's model
            when = day - timedelta(weeks=weeks)
            if when < p.start_date + timedelta(days=30):
                continue
            result = one_project(built, p.project_id, when)
            project_rows.append(dict(result["row"], as_of=day, forecast_day=when, latest=weeks == 0))
        a = result["activities"]
        why[p.project_id] = reasons(result, result["pm"], built["type_overrun"], history_count)
        project_rows[-1]["reasons"] = json.dumps(why[p.project_id])
        a = a.assign(ai_status=[activity_status(r, day) for r in a.itertuples()])
        activity_rows.append(a.assign(as_of=day)[["as_of", "project_id", "milestone_id", "activity_id", "seq", "name", "type", "responsible",
                                                  "depends_on", "planned_start", "planned_end", "actual_start", "actual_end", "ai_start", "ai_end",
                                                  "planned_cost", "spent", "ai_final", "progress", "ai_status"]])
        m = data["milestones"][data["milestones"]["project_id"] == p.project_id]
        g = a.groupby("milestone_id")
        milestone_rows.append(pd.DataFrame({"as_of": day, "project_id": p.project_id, "milestone_id": m["milestone_id"].values, "seq": m["seq"].values,
                                            "name": m["name"].values, "planned_end": m["planned_end"].values,
                                            "planned_cost": m["milestone_id"].map(g["planned_cost"].sum()).values,
                                            "spent": m["milestone_id"].map(g["spent"].sum()).values,
                                            "ai_final": m["milestone_id"].map(g["ai_final"].sum()).values,
                                            "ai_end": m["milestone_id"].map(g["ai_end"].max()).values,
                                            "progress": m["milestone_id"].map((a["planned_cost"] * a["progress"]).groupby(a["milestone_id"]).sum() / g["planned_cost"].sum()).values}))
        impacts = risk_impacts(result, data["risks"][data["risks"]["project_id"] == p.project_id], day)
        risk_rows += impacts
        all_actions += actions(result, impacts, day)

    forecasts = pd.DataFrame(project_rows)
    latest = forecasts[forecasts["latest"]].copy()
    notes = summaries(day, latest, data, why)
    outbox = tenant.folder / "outbox"
    outbox.mkdir(exist_ok=True)
    for n in notes:
        (outbox / f"{day:%Y-%m-%d}-{n['bu'].lower()}.md").write_text(n["text"])

    s = built["scores"]
    run = {"as_of": day, "run_at": datetime.now().isoformat(timespec="seconds"), "cost_model": built["choice"]["cost"],
           "finish_model": built["choice"]["days"], "train": len(built["split"]["train"]), "validate": len(built["split"]["validate"]),
           "test": len(built["split"]["test"]), "rows": built["rows"], "checks": json.dumps(built["checks"]), "ranges": json.dumps(built["ranges"]),
           "type_overrun": json.dumps(built["type_overrun"]), "scores": json.dumps(s),
           "note": f"{len(active)} projects; test error AI {s['AI forecast']['Average error']:.1%}, PM {s['PM forecast']['Average error']:.1%}"}
    tables = {"runs": pd.DataFrame([run]), "project_forecasts": forecasts, "milestone_forecasts": pd.concat(milestone_rows),
              "activity_forecasts": pd.concat(activity_rows), "risk_impacts": pd.DataFrame(risk_rows), "summaries": pd.DataFrame(notes),
              "evaluation": built["tested"], "importance": built["importance"].rename_axis("feature").rename("value").reset_index()}
    write(tenant, day, tables, all_actions, run)
    counts = latest["status"].value_counts().to_dict()
    log(f"  done: {counts}; {len(all_actions)} suggested actions; {len(notes)} BU summaries in the outbox folder")
    return run


if __name__ == "__main__":
    for key in sys.argv[1:] or store.tenants():
        nightly(key)
