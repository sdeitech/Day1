"""ESS: how many of each flower will sell tomorrow?

One row = one flower on one day. Everything in the row is known the evening before.
"""

from datetime import date
from pathlib import Path

import pandas as pd
from sklearn.compose import make_column_transformer
from sklearn.ensemble import RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder

HERE = Path(__file__).parent
VALIDATE_FROM = pd.Timestamp("2024-11-01")
TEST_FROM = pd.Timestamp("2025-02-01")

# Flower-buying days in China, where this shop data is set. Dates are known in advance.
EVENTS = [
    ("New Year", date(2024, 2, 10)), ("New Year", date(2025, 1, 29)),
    ("Valentine's Day", date(2024, 2, 14)), ("Valentine's Day", date(2025, 2, 14)),
    ("Women's Day", date(2024, 3, 8)), ("Women's Day", date(2025, 3, 8)),
    ("Mother's Day", date(2024, 5, 12)), ("Mother's Day", date(2025, 5, 11)),
    ("520 Day", date(2024, 5, 20)), ("520 Day", date(2025, 5, 20)),
    ("Qixi", date(2024, 8, 10)), ("Teachers' Day", date(2024, 9, 10)), ("Christmas", date(2024, 12, 25)),
]
EVENT_NAMES = list(dict.fromkeys(name for name, _ in EVENTS))
CATEGORIES = ["flower", "weekday"]
NUMBERS = ["sales_1_day_ago", "sales_7_days_ago", "sales_14_days_ago", "average_7_days", "average_28_days",
           "price_7_days"] + [f"near {e}" for e in EVENT_NAMES]


def clean(raw: pd.DataFrame) -> tuple[pd.DataFrame, list]:
    df = raw.drop_duplicates().copy()
    gaps = [("Duplicate rows", len(raw) - len(df), "Extra copies removed")]
    df["date"] = pd.to_datetime(df["sale_date"], errors="coerce").dt.normalize()
    df[["quantity", "unit_price"]] = df[["quantity", "unit_price"]].apply(pd.to_numeric, errors="coerce")
    names = df["flower"].astype("string").str.strip().str.capitalize()
    gaps.append(("Different spellings of one flower", df["flower"].nunique() - names.nunique(), "Names standardised (also translated from Chinese)"))
    df["flower"] = names
    bad = df["date"].isna() | names.isna() | ~(df["quantity"] > 0) | ~(df["unit_price"] > 0)
    gaps.append(("Missing date or name, or no valid quantity or price", int(bad.sum()), "Rows removed"))
    return df[~bad], gaps


def daily_table(sales: pd.DataFrame) -> tuple[pd.DataFrame, list]:
    days = pd.date_range(sales["date"].min(), sales["date"].max())
    gaps = [("Dates with no sales at all", len(days) - sales["date"].nunique(), "Would be left blank, never filled with zero")]
    grid = pd.MultiIndex.from_product([sorted(sales["flower"].unique()), sales["date"].drop_duplicates().sort_values()], names=["flower", "date"])
    day = sales.groupby(["flower", "date"]).agg(units_sold=("quantity", "sum"), price=("unit_price", "mean")).reindex(grid)
    silent = int(day["units_sold"].isna().sum())
    gaps.append((f"Flower with no sale on a day other flowers sold ({silent / len(day):.0%} of rows)", silent,
                 "Counted as 0, because the platform was open. This is an assumption"))
    day["units_sold"] = day["units_sold"].fillna(0)
    day = day.reset_index()

    flower = day.groupby("flower")
    for n in (1, 7, 14):
        day[f"sales_{n}_day{'s' if n > 1 else ''}_ago"] = flower["units_sold"].shift(n)
    for n in (7, 28):
        # shift(1) first, so the day being predicted is not inside its own average
        day[f"average_{n}_days"] = flower["units_sold"].transform(lambda s: s.shift(1).rolling(n).mean())
    day["price_7_days"] = flower["price"].transform(lambda s: s.shift(1).rolling(7, min_periods=1).mean())
    day["weekday"] = day["date"].dt.day_name()
    for event in EVENT_NAMES:
        # 1 on the event day, falling to 0 four days away
        dates = [pd.Timestamp(d) for name, d in EVENTS if name == event]
        day[f"near {event}"] = [max(max(0, 1 - abs((x - d).days) / 4) for d in dates) for x in day["date"]]
    return day, gaps


def models() -> dict:
    def prepare():
        return make_column_transformer((OneHotEncoder(handle_unknown="ignore"), CATEGORIES), remainder="passthrough")
    return {
        "Linear regression": make_pipeline(prepare(), LinearRegression()),
        "Random forest": make_pipeline(prepare(), RandomForestRegressor(400, min_samples_leaf=5, max_features=0.5, random_state=0, n_jobs=-1)),
    }


def score(actual: pd.Series, forecast: pd.Series) -> dict:
    error = (actual - forecast).abs()
    return {"MAE (units)": error.mean(), "WAPE": error.sum() / actual.sum()}


def choose(train: pd.DataFrame) -> tuple[str, dict]:
    """Pick the model on the last part of the training period, so the test days stay unseen."""
    early, late = train[train["date"] < VALIDATE_FROM], train[train["date"] >= VALIDATE_FROM]
    error = {}
    for name, model in models().items():
        forecast = model.fit(early[CATEGORIES + NUMBERS], early["units_sold"]).predict(late[CATEGORIES + NUMBERS]).clip(min=0)
        error[name] = score(late["units_sold"], forecast)["MAE (units)"]
    return min(error, key=error.get), error


def predict_own(raw: pd.DataFrame, model) -> tuple[pd.DataFrame, pd.DataFrame, list]:
    """Forecast the day after the last sale in data the user typed or uploaded. Nothing is saved."""
    sales, gaps = clean(raw)
    if sales.empty:
        return pd.DataFrame(), pd.DataFrame(), gaps
    tomorrow = sales["date"].max() + pd.Timedelta(days=1)
    blank = pd.DataFrame({"flower": sales["flower"].unique(), "date": tomorrow, "quantity": 0})
    table, _ = daily_table(pd.concat([sales, blank]))
    latest = table[table["date"] == tomorrow].copy()
    ready = latest[NUMBERS].notna().all(axis=1)
    latest.loc[ready, "forecast"] = model.predict(latest.loc[ready, CATEGORIES + NUMBERS]).clip(min=0) if ready.any() else []
    return latest, table[table["date"] < tomorrow], gaps


def run() -> dict:
    raw = pd.read_csv(HERE / "data" / "ess_flower_sales.csv")
    sales, gaps = clean(raw)
    table, more = daily_table(sales)
    start = table["date"].min() + pd.Timedelta(days=28)
    early = table["date"] < start
    usable = table[~early & table["price_7_days"].notna()].copy()
    gaps += more + [
        ("First 28 days of each flower, not enough history", len(table) - len(usable), "Not used to train or test"),
        ("No stock or stockout column", len(raw), "We see what sold, not what customers wanted, so the forecast can be too low"),
        ("No waste, promotion or weather column", len(raw), "Event dates added from the calendar, the rest is unknown"),
        ("Only 17 months of data", int((sales["date"].max() - sales["date"].min()).days + 1), "Each yearly event is seen once in training"),
    ]
    train, test = usable[usable["date"] < TEST_FROM], usable[usable["date"] >= TEST_FROM].copy()

    actual = test["units_sold"]
    scores = {"Baseline: same day last week": score(actual, test["sales_7_days_ago"])}
    fitted = {}
    for name, model in models().items():
        fitted[name] = model.fit(train[CATEGORIES + NUMBERS], train["units_sold"])
        test[name] = model.predict(test[CATEGORIES + NUMBERS]).clip(min=0)
        scores[name] = score(actual, test[name])

    main, validation = choose(train)
    events = test[[f"near {e}" for e in EVENT_NAMES]].max(axis=1) > 0
    split = {label: {name: score(actual[m], test.loc[m, column])["WAPE"] for name, column in
                     (("baseline", "sales_7_days_ago"), ("model", main))} for label, m in (("Event days", events), ("Normal days", ~events))}
    weekly = test.assign(week=test["date"].dt.to_period("W")).groupby(["flower", "week"])[["units_sold", "sales_7_days_ago", main]].sum()
    weekly = {"baseline": score(weekly["units_sold"], weekly["sales_7_days_ago"])["WAPE"], "model": score(weekly["units_sold"], weekly[main])["WAPE"]}
    final = test.assign(forecast=test[main].round().astype(int), baseline=test["sales_7_days_ago"].astype(int), sold=actual.astype(int))
    final["error"] = (final["sold"] - final["forecast"]).abs()
    final = final[["date", "weekday", "flower", "baseline", "forecast", "sold", "error"]].sort_values(["date", "flower"])
    weekday_average = train.groupby("weekday")["units_sold"].mean()
    return {"gaps": gaps, "scores": scores, "final": final, "train": train, "test": test, "main": main, "model": fitted[main], "validation": validation, "split": split, "weekly": weekly, "weekdays": weekday_average}
