"""AI forecasting: activity level first, then milestone and project totals (option C).

For every unfinished activity the model predicts two numbers:
- its final cost as a multiple of its planned cost
- its final duration as a multiple of its planned duration
The activities are then added up, and the dates are pushed through the dependencies to get the finish date.

Everything the model sees is known on the forecast date. Nothing from later days is used.
"""

from datetime import timedelta

import numpy as np
import pandas as pd
from sklearn.compose import make_column_transformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.inspection import permutation_importance
from sklearn.linear_model import Ridge
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

CATEGORIES = ["type"]
NUMBERS = ["seq", "cost_share", "planned_days", "started", "progress", "spent_ratio", "elapsed_ratio", "start_delay",
           "cpi", "spi", "finished_cost_ratio", "finished_days_ratio", "done_share", "project_elapsed"]
FEATURE_NAMES = {
    "type": "Type of work", "seq": "Position in the plan", "cost_share": "Share of the budget", "planned_days": "Planned days",
    "started": "Started or not", "progress": "Progress reported", "spent_ratio": "Spent so far against plan",
    "elapsed_ratio": "Days used against plan", "start_delay": "Late start", "cpi": "Project cost efficiency so far (CPI)",
    "spi": "Project schedule efficiency so far (SPI)", "finished_cost_ratio": "Cost of finished work against plan",
    "finished_days_ratio": "Duration of finished work against plan", "done_share": "Share of work finished",
    "project_elapsed": "Share of planned time used"}
STAGES = ["Early", "Middle", "Late"]
DAY = timedelta(days=1)


# ---------- the facts known on one day ----------
def by_project(data: dict) -> dict:
    """One small bundle of tables per project."""
    acts = data["activities"].copy()
    acts["planned_days"] = (acts["planned_end"] - acts["planned_start"]).dt.days.clip(lower=1)
    owner = acts.set_index("activity_id")["project_id"]
    spend = data["expenditures"].assign(project_id=lambda d: d["activity_id"].map(owner))
    progress = data["progress_reports"].assign(project_id=lambda d: d["activity_id"].map(owner))
    base = data["baselines"].sort_values("version")
    bundles = {}
    for p in data["projects"].itertuples():
        versions = base[base["project_id"] == p.project_id]
        bundles[p.project_id] = {
            "project": p, "acts": acts[acts["project_id"] == p.project_id].sort_values("seq").reset_index(drop=True),
            "spend": spend[spend["project_id"] == p.project_id], "progress": progress[progress["project_id"] == p.project_id],
            "versions": versions, "pm": data["pm_forecasts"][data["pm_forecasts"]["project_id"] == p.project_id].sort_values("as_of")}
    return bundles


def baseline_on(bundle: dict, day: pd.Timestamp) -> pd.Series:
    """The latest baseline approved on or before this day."""
    versions = bundle["versions"]
    return versions[versions["approved_on"] <= day].iloc[-1] if (versions["approved_on"] <= day).any() else versions.iloc[0]


def state(bundle: dict, day: pd.Timestamp) -> pd.DataFrame:
    a = bundle["acts"].copy()
    a["started"] = a["actual_start"] <= day
    a["finished"] = a["actual_end"] <= day
    a["spent"] = a["activity_id"].map(bundle["spend"][bundle["spend"]["date"] <= day].groupby("activity_id")["amount"].sum()).fillna(0.0)
    reports = bundle["progress"][bundle["progress"]["date"] <= day].sort_values("date").groupby("activity_id")["percent"].last()
    a["progress"] = a["activity_id"].map(reports).fillna(0) / 100
    a.loc[a["finished"], "progress"] = 1.0
    a.loc[~a["started"], "progress"] = 0.0
    a["actual_start"] = a["actual_start"].where(a["started"])
    a["actual_end"] = a["actual_end"].where(a["finished"])
    return a


def features(a: pd.DataFrame, bundle: dict, day: pd.Timestamp) -> tuple[pd.DataFrame, dict]:
    """Rows for the unfinished activities, plus the project's figures on that day."""
    budget = a["planned_cost"].sum()
    earned, spent = (a["planned_cost"] * a["progress"]).sum(), a["spent"].sum()
    share = ((day - a["planned_start"]).dt.days / a["planned_days"]).clip(0, 1)
    planned_value = (a["planned_cost"] * share).sum()
    done = a[a["finished"]]
    start, finish = bundle["project"].start_date, bundle["versions"].iloc[0]["planned_finish"]
    summary = {
        "budget": budget, "earned": earned, "spent": spent,
        "cpi": float(np.clip(earned / spent, 0.3, 3)) if spent else 1.0,
        "spi": float(np.clip(earned / planned_value, 0.2, 3)) if planned_value else 1.0,
        "finished_cost_ratio": done["spent"].sum() / done["planned_cost"].sum() if len(done) else 1.0,
        "finished_days_ratio": ((done["actual_end"] - done["actual_start"]).dt.days / done["planned_days"]).mean() if len(done) else 1.0,
        "done_share": done["planned_cost"].sum() / budget,
        "project_elapsed": (day - start).days / max((finish - start).days, 1),
    }
    rows = a[~a["finished"]].copy()
    rows["cost_share"] = rows["planned_cost"] / budget
    rows["spent_ratio"] = rows["spent"] / rows["planned_cost"]
    rows["elapsed_ratio"] = np.where(rows["started"], (day - rows["actual_start"]).dt.days / rows["planned_days"], 0.0)
    late = np.where(rows["started"], (rows["actual_start"] - rows["planned_start"]).dt.days, (day - rows["planned_start"]).dt.days.clip(lower=0))
    rows["start_delay"] = late / rows["planned_days"]
    rows["started"] = rows["started"].astype(int)
    for key in ("cpi", "spi", "finished_cost_ratio", "finished_days_ratio", "done_share", "project_elapsed"):
        rows[key] = summary[key]
    return rows, summary


def snapshots(bundles: dict, ids: list) -> tuple[pd.DataFrame, dict]:
    """Features at every monthly checkpoint, the same days the PM made a forecast."""
    rows, saved = [], {}
    for pid in ids:
        bundle = bundles[pid]
        for day in bundle["pm"]["as_of"]:
            a = state(bundle, day)
            open_rows, summary = features(a, bundle, day)
            saved[(pid, day)] = (a, summary)
            rows.append(open_rows.assign(project_id=pid, as_of=day))
    rows = pd.concat(rows, ignore_index=True)
    final = bundles_activities(bundles, ids)
    rows = rows.merge(final, on="activity_id", how="left")
    return rows, saved


def bundles_activities(bundles: dict, ids: list) -> pd.DataFrame:
    """What really happened to each activity. Used only as the answer when training."""
    acts = pd.concat([bundles[p]["acts"] for p in ids])
    return pd.DataFrame({"activity_id": acts["activity_id"],
                         "cost_target": np.log(acts["actual_cost"] / acts["planned_cost"]),
                         "days_target": np.log((acts["actual_end"] - acts["actual_start"]).dt.days.clip(lower=1) / acts["planned_days"])})


# ---------- models ----------
def families() -> dict:
    def prepare():
        return make_column_transformer((OneHotEncoder(handle_unknown="ignore", sparse_output=False), CATEGORIES), remainder="passthrough")
    return {
        "Linear regression": lambda: make_pipeline(prepare(), StandardScaler(), Ridge(alpha=1.0)),
        "Gradient boosting": lambda: make_pipeline(prepare(), HistGradientBoostingRegressor(
            max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=20, random_state=0)),
    }


def fit(rows: pd.DataFrame, cost_family: str, days_family: str) -> dict:
    x = rows[CATEGORIES + NUMBERS]
    return {"cost": families()[cost_family]().fit(x, rows["cost_target"]), "days": families()[days_family]().fit(x, rows["days_target"]),
            "cost_family": cost_family, "days_family": days_family}


def schedule(a: pd.DataFrame, day: pd.Timestamp, days_ratio: dict, extra: dict | None = None) -> tuple[dict, dict]:
    """Push the dates through the dependencies. `extra` adds days to activities, to test a risk."""
    extra = extra or {}
    start, end = {}, {}
    for r in a.itertuples():
        if r.finished:
            start[r.activity_id], end[r.activity_id] = r.actual_start, r.actual_end
            continue
        length = timedelta(days=float(r.planned_days * days_ratio[r.activity_id] + extra.get(r.activity_id, 0)))
        if r.started:
            start[r.activity_id] = r.actual_start
            end[r.activity_id] = max(day + DAY, r.actual_start + length)
        else:
            before = [end[d] + DAY for d in str(r.depends_on or "").split(",") if d]
            start[r.activity_id] = max([day] + before)
            end[r.activity_id] = start[r.activity_id] + length
    return start, end


def forecast(models: dict, a: pd.DataFrame, rows: pd.DataFrame, summary: dict, day: pd.Timestamp) -> dict:
    """AI forecast for one project on one day, at activity, milestone and project level."""
    a = a.copy()
    if len(rows):
        x = rows[CATEGORIES + NUMBERS]
        cost_ratio = pd.Series(np.exp(models["cost"].predict(x)), rows["activity_id"].values)
        days_ratio = pd.Series(np.exp(models["days"].predict(x)), rows["activity_id"].values).clip(lower=0.5)
    else:
        cost_ratio = days_ratio = pd.Series(dtype=float)
    a["ai_final"] = np.where(a["finished"], a["spent"],
                             np.maximum(a["planned_cost"] * a["activity_id"].map(cost_ratio).fillna(1.0), a["spent"]))
    start, end = schedule(a, day, days_ratio.to_dict())
    a["ai_start"], a["ai_end"] = a["activity_id"].map(start), a["activity_id"].map(end)
    remaining = a.loc[~a["finished"], "planned_cost"].sum() - (a.loc[~a["finished"], "planned_cost"] * a.loc[~a["finished"], "progress"]).sum()
    evm = summary["spent"] + remaining / summary["cpi"]
    return {"activities": a, "ai_final": float(a["ai_final"].sum()), "ai_finish": max(end.values()), "evm_final": float(evm),
            "days_ratio": days_ratio.to_dict(), "summary": summary}


def stage(done: float) -> str:
    return STAGES[0] if done < 1 / 3 else STAGES[1] if done < 2 / 3 else STAGES[2]


def evaluate(models: dict, bundles: dict, rows: pd.DataFrame, saved: dict, ids: list) -> pd.DataFrame:
    """Past projects: AI, PM, the standard EVM formula and the budget, all at the PM's own checkpoints."""
    out = []
    for (pid, day), (a, summary) in saved.items():
        if pid not in ids:
            continue
        bundle, p = bundles[pid], bundles[pid]["project"]
        result = forecast(models, a, rows[(rows["project_id"] == pid) & (rows["as_of"] == day)], summary, day)
        pm = bundle["pm"][bundle["pm"]["as_of"] == day].iloc[0]
        base = baseline_on(bundle, day)
        out.append({"project_id": pid, "as_of": day, "stage": stage(summary["earned"] / summary["budget"]),
                    "actual_final": p.final_cost, "budget": base["budget"], "pm_final": pm["final_forecast"], "ai_final": result["ai_final"],
                    "evm_final": result["evm_final"], "actual_finish": p.actual_finish, "planned_finish": base["planned_finish"],
                    "pm_finish": pm["forecast_finish"], "ai_finish": result["ai_finish"]})
    return pd.DataFrame(out)


def scores(table: pd.DataFrame) -> dict:
    """Forecast error = |predicted - actual| / actual x 100, as an average over all checkpoints."""
    result = {}
    for method, column in (("Budget as planned", "budget"), ("EVM formula", "evm_final"), ("PM forecast", "pm_final"), ("AI forecast", "ai_final")):
        error = (table[column] - table["actual_final"]) / table["actual_final"]
        result[method] = {"Average error": float(error.abs().mean()), "Bias": float(error.mean())}
    for method, column in (("Budget as planned", "planned_finish"), ("PM forecast", "pm_finish"), ("AI forecast", "ai_finish")):
        days = (table[column] - table["actual_finish"]).dt.days
        result[method] |= {"Finish error (days)": float(days.abs().mean()), "Finish bias (days)": float(days.mean())}
    return result


def ranges(table: pd.DataFrame) -> dict:
    """How wrong the AI was on validation projects, by stage. Used to show a range around each forecast."""
    out = {}
    for name in STAGES:
        part = table[table["stage"] == name]
        if len(part) < 5:
            part = table
        cost = np.log(part["actual_final"] / part["ai_final"])
        days = (part["actual_finish"] - part["ai_finish"]).dt.days
        out[name] = {"cost": (float(cost.quantile(0.1)), float(cost.quantile(0.9))), "days": (float(days.quantile(0.1)), float(days.quantile(0.9)))}
    return out


def build(data: dict, log=print) -> dict:
    """Choose, test and train the models on one tenant's own completed projects."""
    bundles = by_project(data)
    done = data["projects"][data["projects"]["status"] == "Completed"].sort_values("start_date")["project_id"].tolist()
    a, b = int(len(done) * 0.6), int(len(done) * 0.8)
    train, validate, test = done[:a], done[a:b], done[b:]
    rows, saved = snapshots(bundles, done)
    part = lambda ids: rows[rows["project_id"].isin(ids)]

    # 1. choose each model on the validation projects
    choice, checks = {}, {}
    for target, measure in (("cost", "AI forecast"), ("days", "AI forecast")):
        errors = {}
        for name in families():
            models = fit(part(train), name, name)
            table = evaluate(models, bundles, rows, saved, validate)
            s = scores(table)[measure]
            errors[name] = s["Average error"] if target == "cost" else s["Finish error (days)"]
        choice[target], checks[target] = min(errors, key=errors.get), errors
    log(f"  chosen on validation: cost {choice['cost']}, finish {choice['days']}")
    models = fit(part(train), choice["cost"], choice["days"])
    spread = ranges(evaluate(models, bundles, rows, saved, validate))

    # 2. test once on the newest completed projects
    models = fit(part(train + validate), choice["cost"], choice["days"])
    tested = evaluate(models, bundles, rows, saved, test)
    tested["ai_low"] = [r.ai_final * np.exp(spread[r.stage]["cost"][0]) for r in tested.itertuples()]
    tested["ai_high"] = [r.ai_final * np.exp(spread[r.stage]["cost"][1]) for r in tested.itertuples()]
    x_test = part(test)
    drop = permutation_importance(models["cost"], x_test[CATEGORIES + NUMBERS], x_test["cost_target"], scoring="neg_mean_absolute_error",
                                  n_repeats=5, random_state=0)
    importance = pd.Series(drop.importances_mean, CATEGORIES + NUMBERS).sort_values(ascending=False)

    # 3. the model used tonight learns from every completed project
    final = fit(rows, choice["cost"], choice["days"])
    history = pd.concat([bundles[p]["acts"] for p in done])
    type_overrun = (history.groupby("type")["actual_cost"].sum() / history.groupby("type")["planned_cost"].sum() - 1).to_dict()
    return {"models": final, "bundles": bundles, "choice": choice, "checks": checks, "ranges": spread, "tested": tested,
            "scores": scores(tested), "importance": importance, "type_overrun": type_overrun,
            "split": {"train": train, "validate": validate, "test": test}, "rows": len(rows)}
