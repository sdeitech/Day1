"""ESS: how many flowers will sell tomorrow? Plain Python + scikit-learn, no AI in this file."""

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

from generate_data import ESS_CSV, EVENTS, ensure_data

TEST_DAYS = 28
FEATURES = ["sales_1_day_ago", "sales_7_days_ago", "sales_14_days_ago", "avg_7_days", "avg_28_days",
            "promotion", "price", "event"] + [f"weekday_{i}" for i in range(7)]
state = {}  # results of earlier steps, shared between the tools


def load_flower_sales():
    ensure_data()
    raw = pd.read_csv(ESS_CSV, parse_dates=["date"])
    df = raw.drop_duplicates(["date", "flower_type"]).copy()
    negative = df.units_sold < 0
    df.loc[negative, "units_sold"] = None
    state.clear()
    state["last_day"] = df[df.units_sold.notna()].date.max()
    parts, missing = [], 0
    for flower, f in df.groupby("flower_type"):
        f = f.set_index("date").sort_index()
        full = f.reindex(pd.date_range(f.index.min(), state["last_day"] + pd.Timedelta(days=1)))
        missing += len(full) - len(f)
        full["flower_type"] = flower
        full["real"] = full.units_sold.notna()  # only real sales are used to train and score
        full["promotion"] = full.promotion.fillna(0)
        full["price"] = full.price.ffill()
        # Fill a gap with the same weekday last week (past data only)
        for day in full.index[~full.real & (full.index <= state["last_day"])]:
            full.loc[day, "units_sold"] = full.units_sold.get(day - pd.Timedelta(days=7), np.nan)
        parts.append(full.rename_axis("date").reset_index())
    df = state["sales"] = pd.concat(parts, ignore_index=True)
    return {"flowers": sorted(df.flower_type.unique()), "from": str(df.date.min().date()),
            "to": str(state["last_day"].date()),
            "data_gaps": {"duplicate_rows_removed": len(raw) - len(raw.drop_duplicates(["date", "flower_type"])),
                          "negative_sales_replaced": int(negative.sum()), "missing_days_filled": missing,
                          "fill_rule": "same weekday last week; filled days are not used for scoring"},
            "sold_out_days": int((df.units_sold >= df.opening_stock).sum())}


def calculate_sales_features():
    df = state["sales"]
    past = df.groupby("flower_type").units_sold
    # Every feature looks BACK from the day being predicted, so no future data leaks in
    for n, name in ((1, "sales_1_day_ago"), (7, "sales_7_days_ago"), (14, "sales_14_days_ago")):
        df[name] = past.shift(n)
    df["avg_7_days"] = past.transform(lambda s: s.shift(1).rolling(7).mean())
    df["avg_28_days"] = past.transform(lambda s: s.shift(1).rolling(28).mean())
    df["event"] = df.date.dt.strftime("%Y-%m-%d").isin(EVENTS).astype(int)
    for i in range(7):
        df[f"weekday_{i}"] = (df.date.dt.weekday == i).astype(int)
    rows = df.dropna(subset=FEATURES)
    cut = state["last_day"] - pd.Timedelta(days=TEST_DAYS)
    state["tomorrow"] = rows[rows.date > state["last_day"]].copy()
    state["train"] = rows[rows.real & (rows.date <= cut)]
    state["test"] = rows[rows.real & (rows.date > cut)].copy()
    return {"features": FEATURES[:8] + ["weekday"], "training_rows": len(state["train"]),
            "test_rows": len(state["test"]), "test_period_days": TEST_DAYS}


def demand_baseline(flower="all"):
    """Rule: tomorrow will sell the same as the same weekday last week."""
    for part in ("test", "tomorrow"):
        state[part]["baseline"] = state[part].sales_7_days_ago
    t = pick(state["tomorrow"], flower)
    return {"rule": "same day last week", "forecast_for": tomorrow(),
            "units": {r.flower_type: int(r.baseline) for r in t.itertuples()}}


def fit_predict(train, rows):
    """One Linear Regression per flower."""
    out = pd.Series(index=rows.index, dtype=float)
    for flower, r in rows.groupby("flower_type"):
        t = train[train.flower_type == flower]
        out[r.index] = LinearRegression().fit(t[FEATURES], t.units_sold).predict(r[FEATURES]).clip(min=0)
    return out


def predict_flower_demand(flower="all"):
    test = state["test"]
    test["ml"] = fit_predict(state["train"], test)  # this model never saw the test days
    everything = pd.concat([state["train"], test])
    # One-week rolling forecast: each day, retrain on the days before it, then predict it
    week = sorted(test.date.unique())[-7:]
    state["rolling"] = pd.concat([
        test[test.date == day].assign(ml=lambda r: fit_predict(everything[everything.date < day], r))
        for day in week])
    t = state["tomorrow"]
    t["ml"] = fit_predict(everything, t)
    # Safety stock: covers the under-forecast on about 9 of 10 test days
    short = (test.units_sold - test.ml).groupby(test.flower_type).quantile(0.9).clip(lower=0)
    t["stock"] = np.ceil(t.ml.round() + t.flower_type.map(short)).astype(int)
    return {"model": "Linear Regression", "forecast_for": tomorrow(),
            "forecast": [{"flower": r.flower_type, "expected_units": round(r.ml),
                          "same_day_last_week": int(r.sales_7_days_ago),
                          "difference_vs_last_week": round(r.ml) - int(r.sales_7_days_ago),
                          "sold_today": int(r.sales_1_day_ago),
                          "difference_vs_today": round(r.ml) - int(r.sales_1_day_ago),
                          "average_last_7_days": round(r.avg_7_days, 1),
                          "promotion_tomorrow": bool(r.promotion), "event_tomorrow": bool(r.event),
                          "stock_needed_with_safety": r.stock} for r in pick(t, flower).itertuples()]}


def evaluate_demand_forecast(flower="all"):
    def score(rows, col):
        error = (rows.units_sold - rows[col]).abs()
        return {"mae_units": round(error.mean(), 2), "wape_percent": round(100 * error.sum() / rows.units_sold.sum(), 1)}

    def both(rows):
        return {"same_test_rows_for_both": len(rows), "baseline": score(rows, "baseline"),
                "linear_regression": score(rows, "ml")}

    test, rolling = both(pick(state["test"], flower)), both(pick(state["rolling"], flower))
    better = test["linear_regression"]["wape_percent"] < test["baseline"]["wape_percent"]
    return {"flower": flower, "test_last_28_days": test, "rolling_last_7_days": rolling,
            "better_by_wape": "linear_regression" if better else "baseline"}


def pick(rows, flower):
    flower = (flower or "all").lower().strip()
    known = sorted(rows.flower_type.unique())
    if flower == "all":
        return rows
    match = [f for f in known if flower in (f, f + "s", f[:-1] + "ies")]
    if not match:
        raise ValueError(f"No data for '{flower}'. Available: {', '.join(known)}")
    return rows[rows.flower_type == match[0]]


def tomorrow():
    return str((state["last_day"] + pd.Timedelta(days=1)).date())


def output_table():
    t = state["tomorrow"]
    return pd.DataFrame({"flower": t.flower_type, "baseline": t.baseline.astype(int),
                         "model": t.ml.round().astype(int), "stock_needed": t.stock})
