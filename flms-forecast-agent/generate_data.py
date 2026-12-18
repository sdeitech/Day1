"""Make synthetic project data for two client organisations (tenants).

Each tenant gets its own database file. Completed projects are the history the AI learns from.
Active projects are the ones the agent checks every night. Only facts known up to TODAY are stored.

Run: python generate_data.py
"""

import sqlite3
from datetime import date, timedelta

import numpy as np
import pandas as pd

import store

TODAY = store.TODAY

# milestone, activity, type, cost weight, duration weight, depends on (row numbers)
TEMPLATE = [
    ("Requirement analysis", "Stakeholder interviews", "analysis", 3, 3, []),
    ("Requirement analysis", "Requirement document", "analysis", 4, 4, [0]),
    ("Requirement analysis", "Requirement sign-off", "analysis", 1, 1, [1]),
    ("Design", "UI design", "design", 6, 5, [2]),
    ("Design", "Architecture design", "design", 5, 4, [2]),
    ("Design", "Design review", "design", 1, 1, [3, 4]),
    ("Development", "Backend development", "development", 20, 12, [5]),
    ("Development", "Frontend development", "development", 16, 10, [5]),
    ("Development", "Integration", "development", 8, 5, [6, 7]),
    ("Testing", "Test planning", "testing", 2, 2, [5]),
    ("Testing", "System testing", "testing", 9, 6, [8, 9]),
    ("Testing", "User acceptance testing", "testing", 6, 4, [10]),
    ("Deployment", "Environment setup", "deployment", 5, 3, [8]),
    ("Deployment", "Go-live", "deployment", 3, 1, [11, 12]),
    ("Deployment", "Hypercare", "deployment", 4, 4, [13]),
]
# How much each type of work tends to slip. Hidden from the model, it must learn it from history.
TYPE_RISK = {"analysis": 0.2, "design": 0.4, "development": 1.0, "testing": 0.7, "deployment": 0.5}

RISKS = [
    ("Key developer may leave", "Backend development", "Pair a second developer on the critical modules"),
    ("Third-party API may not be ready", "Integration", "Agree a date with the vendor and build a mock API"),
    ("Client sign-off may be late", "User acceptance testing", "Book the review dates with the client now"),
    ("Test environment may not be available", "System testing", "Reserve the environment two weeks ahead"),
    ("Security audit may find issues", "Go-live", "Run a security scan during development"),
    ("Data migration may be harder than expected", "Environment setup", "Do a trial migration early"),
    ("Design changes requested late", "Frontend development", "Freeze the design after the review"),
    ("Requirements may change", "Requirement document", "Agree a change process with the client"),
]

TENANTS = {
    "alpha": {"name": "Alpha Health Services (fictional)", "seed": 11,
              "bus": {"Hospitals": "Meera Iyer", "Insurance": "Rohan Mehta", "Pharmacy": "Kavita Rao"},
              "pms": ["Anil Kumar", "Priya Singh", "Vikram Joshi", "Neha Gupta", "Sanjay Patel", "Pooja Nair"]},
    "beta": {"name": "Beta Infra Solutions (fictional)", "seed": 22,
             "bus": {"Roads": "Arjun Das", "Energy": "Sunita Verma", "Water": "Farhan Ali"},
             "pms": ["Ravi Shankar", "Divya Menon", "Karan Malhotra", "Asha Pillai", "Manoj Tiwari", "Sneha Kulkarni"]},
}
NAMES = ["Healthcare Application", "Patient Portal", "Billing System", "Mobile App", "Data Warehouse", "ERP Upgrade",
         "Claims Platform", "Inventory System", "Customer Portal", "Analytics Dashboard", "HR System", "Payment Gateway",
         "Telemedicine App", "Asset Tracker", "Supplier Portal", "Document System", "CRM Rollout", "Field Service App"]


def round_down(x: float, step: int = 1000) -> int:
    return int(x // step * step)


def make_tenant(key: str, info: dict) -> dict:
    rng = np.random.default_rng(info["seed"])
    people, bus, projects, baselines, milestones, activities = [], [], [], [], [], []
    spend, progress, pm_forecasts, risks = [], [], [], []

    for i, (bu, head) in enumerate(info["bus"].items(), 1):
        bus.append({"bu_id": f"BU{i}", "name": bu, "head": head})
        people.append({"name": head, "role": "BU head", "bu_id": f"BU{i}"})
    pm_bias = {pm: rng.uniform(-0.04, 0.06) for pm in info["pms"]}  # some PMs are optimistic, some careful
    for pm in info["pms"]:
        people.append({"name": pm, "role": "PM", "bu_id": None})

    used = {}
    for p in range(90):
        pid = f"P{p + 1:03d}"
        start = date(2022, 1, 3) + timedelta(days=int(rng.integers(0, 1730)))
        if start > TODAY - timedelta(days=45):
            continue
        name = NAMES[int(rng.integers(0, len(NAMES)))]
        used[(name, start.year)] = used.get((name, start.year), 0) + 1
        title = f"{name} {start.year}" + ["", " II", " III", " IV", " V", " VI", " VII", " VIII"][min(used[(name, start.year)] - 1, 7)]
        budget = round_down(rng.uniform(20, 120) * 100_000, 100_000)
        months = int(rng.integers(6, 15))
        bu = bus[int(rng.integers(0, len(bus)))]
        pm = info["pms"][int(rng.integers(0, len(info["pms"])))]
        complexity, team = rng.normal(), rng.normal()  # hidden project factors

        unit = months * 30.4 / 46  # 46 duration units on the planned critical path
        weight_sum = sum(t[3] for t in TEMPLATE)
        plan_start, plan_end, act_start, act_end, cost_plan, cost_act = {}, {}, {}, {}, {}, {}
        for n, (_, _, kind, w_cost, w_days, deps) in enumerate(TEMPLATE):
            days = max(2, round(w_days * unit))
            plan_start[n] = max([plan_end[d] for d in deps], default=start)
            plan_end[n] = plan_start[n] + timedelta(days=days)
            cost_plan[n] = round_down(budget * w_cost / weight_sum)
            risk = TYPE_RISK[kind]
            slip = np.clip(np.exp(-0.04 + 0.08 * risk + 0.08 * complexity * (0.5 + risk) - 0.06 * team + rng.normal(0, 0.10)), 0.7, 2.2)
            extra = np.exp(0.02 + 0.5 * np.log(slip) + 0.06 * risk * complexity + rng.normal(0, 0.07))
            gap = 0 if not deps else int(rng.exponential(0.8))
            act_start[n] = max([act_end[d] for d in deps], default=start) + timedelta(days=gap)
            act_end[n] = act_start[n] + timedelta(days=max(2, round(days * slip)))
            cost_act[n] = round_down(cost_plan[n] * extra, 100)
        budget = sum(cost_plan.values())
        finish_plan, finish_act = max(plan_end.values()), max(act_end.values())
        done = finish_act <= TODAY

        projects.append({"project_id": pid, "name": title, "bu_id": bu["bu_id"], "pm": pm, "start_date": start,
                         "status": "Completed" if done else "Active", "actual_finish": finish_act if done else None,
                         "final_cost": sum(cost_act.values()) if done else None})
        baselines.append({"project_id": pid, "version": 1, "budget": budget, "planned_finish": finish_plan,
                          "approved_by": bu["head"], "approved_on": start - timedelta(days=14), "reason": "Original baseline"})
        if rng.random() < 0.2:  # an approved change of scope, recorded as a new version
            when = start + (finish_plan - start) * 0.4
            if when <= TODAY:
                baselines.append({"project_id": pid, "version": 2, "budget": round_down(budget * rng.uniform(1.05, 1.15), 100_000),
                                  "planned_finish": finish_plan + timedelta(days=int(rng.integers(15, 45))),
                                  "approved_by": bu["head"], "approved_on": when, "reason": "Client added scope"})

        for m, mname in enumerate(dict.fromkeys(t[0] for t in TEMPLATE), 1):
            rows = [n for n, t in enumerate(TEMPLATE) if t[0] == mname]
            milestones.append({"milestone_id": f"{pid}-M{m}", "project_id": pid, "seq": m, "name": mname,
                               "planned_start": min(plan_start[n] for n in rows), "planned_end": max(plan_end[n] for n in rows),
                               "planned_cost": sum(cost_plan[n] for n in rows)})
        for n, (mname, aname, kind, _, _, deps) in enumerate(TEMPLATE):
            aid = f"{pid}-A{n + 1:02d}"
            started, finished = act_start[n] <= TODAY, act_end[n] <= TODAY
            activities.append({
                "activity_id": aid, "project_id": pid, "milestone_id": f"{pid}-M{list(dict.fromkeys(t[0] for t in TEMPLATE)).index(mname) + 1}",
                "seq": n + 1, "name": aname, "type": kind, "depends_on": ",".join(f"{pid}-A{d + 1:02d}" for d in deps),
                "planned_start": plan_start[n], "planned_end": plan_end[n], "planned_cost": cost_plan[n],
                "actual_start": act_start[n] if started else None, "actual_end": act_end[n] if finished else None,
                "actual_cost": cost_act[n] if finished else None, "responsible": pm if kind in ("analysis", "deployment") else f"{kind.capitalize()} lead"})
            # weekly spending and progress reports, only up to today
            total_days = (act_end[n] - act_start[n]).days
            cuts = list(range(7, total_days, 7)) + [total_days]
            shares = np.diff([0] + cuts) / total_days * (1 + rng.normal(0, 0.05, len(cuts)))
            amounts = np.round(shares / shares.sum() * cost_act[n], -2)
            amounts[-1] = cost_act[n] - amounts[:-1].sum()
            for cut, amount in zip(cuts, amounts):
                day = act_start[n] + timedelta(days=cut)
                if day > TODAY:
                    break
                spend.append({"activity_id": aid, "date": day, "amount": float(amount)})
                pct = 100 if cut == total_days else int(np.clip(round((cut / total_days + rng.normal(0, 0.05)) * 20) * 5, 5, 95))
                progress.append({"activity_id": aid, "date": day, "percent": pct})

        # The PM's own forecast, once a month. Built only from what the PM could see that day.
        day = start + timedelta(days=30)
        while day < min(finish_act, TODAY + timedelta(days=1)):
            pm_forecasts.append(pm_forecast(rng, pid, pm, pm_bias[pm], day, budget, finish_plan, plan_start, plan_end,
                                            act_start, act_end, cost_plan, cost_act))
            day += timedelta(days=30)

        if not done:
            open_acts = [n for n in range(len(TEMPLATE)) if act_end[n] > TODAY]
            for r, (text, target, fix) in enumerate(rng.permutation(np.array(RISKS, dtype=object))[: int(rng.integers(2, 5))]):
                n = next((k for k, t in enumerate(TEMPLATE) if t[1] == target), None)
                if n is None or n not in open_acts:
                    continue
                risks.append({"risk_id": f"{pid}-R{r + 1}", "project_id": pid, "activity_id": f"{pid}-A{n + 1:02d}", "description": text,
                              "probability": round(float(rng.uniform(0.1, 0.6)), 2), "impact_days": int(rng.integers(5, 31)),
                              "direct_cost": round_down(budget * rng.uniform(0, 0.02), 10_000), "mitigation": fix, "owner": pm})

    frames = {"bus": bus, "people": people, "projects": projects, "baselines": baselines, "milestones": milestones,
              "activities": activities, "expenditures": spend, "progress_reports": progress, "pm_forecasts": pm_forecasts, "risks": risks}
    return {k: pd.DataFrame(v) for k, v in frames.items()}


def pm_forecast(rng, pid, pm, bias, day, budget, finish_plan, plan_start, plan_end, act_start, act_end, cost_plan, cost_act) -> dict:
    """PM method: money spent + planned cost of the remaining work, adjusted by the PM's own judgement."""
    spent = earned = remaining = 0.0
    slip = 0
    for n in cost_plan:
        if act_start[n] > day:
            remaining += cost_plan[n]
            continue
        total = (act_end[n] - act_start[n]).days
        part = min(1.0, (day - act_start[n]).days / total)
        spent += cost_act[n] * part
        earned += cost_plan[n] * part
        remaining += cost_plan[n] * (1 - part)
        late = (min(day, act_end[n]) - plan_end[n]).days
        slip = max(slip, late)
    cpi = earned / spent if spent else 1.0
    adjust = bias + 0.35 * (1 / cpi - 1)  # PMs react to overspending, but only partly
    remaining_estimate = remaining * (1 + adjust) * (1 + rng.normal(0, 0.03))
    additional = round_down(budget * rng.uniform(0.01, 0.04), 10_000) if rng.random() < 0.2 else 0
    delay_cost = round_down(max(slip, 0) * budget / max((finish_plan - min(plan_start.values())).days, 1) * 0.3, 10_000)
    finish = finish_plan + timedelta(days=int(0.6 * max(slip, 0) + rng.normal(0, 5)))
    return {"project_id": pid, "as_of": day, "entered_by": pm, "current_expenditure": round_down(spent, 100),
            "remaining_cost": round_down(remaining_estimate, 100), "additional_cost": additional, "delay_cost": delay_cost,
            "final_forecast": round_down(spent, 100) + round_down(remaining_estimate, 100) + additional + delay_cost,
            "forecast_finish": max(finish, day), "note": "Monthly PM forecast"}


def write(key: str, info: dict, frames: dict) -> None:
    folder = store.tenant_folder(key)
    folder.mkdir(parents=True, exist_ok=True)
    for name in ("approved.db", "ai.db"):
        (folder / name).unlink(missing_ok=True)
    with sqlite3.connect(folder / "approved.db") as db:
        db.execute("CREATE TABLE tenant (key TEXT, name TEXT)")
        db.execute("INSERT INTO tenant VALUES (?, ?)", (key, info["name"]))
        for name, frame in frames.items():
            store.plain(frame).to_sql(name, db, index=False)
        store.protect_baselines(db)


def main() -> None:
    users = []
    for key, info in TENANTS.items():
        frames = make_tenant(key, info)
        write(key, info, frames)
        p = frames["projects"]
        print(f"{info['name']}: {len(p)} projects ({(p.status == 'Completed').sum()} completed, {(p.status == 'Active').sum()} active), "
              f"{len(frames['activities'])} activities, {len(frames['expenditures'])} spending rows")
        users += [{"username": f"leader.{key}", "name": "Portfolio lead", "tenant": key, "role": "Leadership"},
                  {"username": f"bu.{key}", "name": frames["bus"].iloc[0]["head"], "tenant": key, "role": "BU head"},
                  {"username": f"pm.{key}", "name": p[p["status"] == "Active"]["pm"].value_counts().index[0], "tenant": key, "role": "PM"}]
    store.save_users(users, password="demo123")
    print("Users: " + ", ".join(u["username"] for u in users) + " (password demo123, for the demo only)")


if __name__ == "__main__":
    main()
