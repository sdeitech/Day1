"""HSS: which patients may cross a risk limit tomorrow?

One row = one patient on one day. Everything in the row is known that evening.
"""

from pathlib import Path

import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import phi

HERE = Path(__file__).parent
SPO2_LIMIT, BP_LIMIT = 92, 160  # training rule from the brief, not a clinical rule
VALIDATE_FROM = pd.Timestamp("2025-02-01")
TEST_FROM = pd.Timestamp("2025-02-16")
VITALS = ["heart_rate", "systolic_bp", "spo2"]
POSSIBLE = {"heart_rate": (20, 250), "systolic_bp": (40, 260), "spo2": (50, 100)}
FEATURES = (VITALS + [f"{v}_before" for v in VITALS] + [f"{v}_change" for v in VITALS] + ["spo2_min", "systolic_bp_max", "risk_today"])


def clean(raw: pd.DataFrame) -> tuple[pd.DataFrame, list]:
    """Remove duplicates and impossible values, and count every problem."""
    df = raw.drop_duplicates().copy()
    gaps = [("Duplicate rows", len(raw) - len(df), "Extra copies removed")]
    df["timestamp"] = pd.to_datetime(df["timestamp"], errors="coerce")
    no_time = df["timestamp"].isna()
    gaps.append(("Missing or unreadable date", int(no_time.sum()), "Rows removed, because a trend needs an order"))
    df = df[~no_time]
    df[VITALS] = df[VITALS].apply(pd.to_numeric, errors="coerce")
    repeated = df.duplicated(["patient_id", "timestamp"]).sum()
    gaps.append(("Two readings for one patient at one time", repeated, "First one kept"))
    df = df.drop_duplicates(["patient_id", "timestamp"])
    missing = int(df[VITALS].isna().sum().sum())
    gaps.append(("Missing vitals", missing, "Left blank and counted, never assumed normal"))
    for vital, (low, high) in POSSIBLE.items():
        df[vital] = df[vital].where(df[vital].between(low, high))
    gaps.append(("Impossible values", int(df[VITALS].isna().sum().sum()) - missing, "Treated as missing"))
    return df, gaps


def daily_table(readings: pd.DataFrame) -> pd.DataFrame:
    """Daily averages, the patient's own previous days, and the change between them."""
    df = readings.assign(date=readings["timestamp"].dt.normalize())
    day = df.groupby(["token", "date"]).agg(
        **{v: (v, "mean") for v in VITALS}, spo2_min=("spo2", "min"), systolic_bp_max=("systolic_bp", "max"),
        readings=("spo2", "size")).reset_index().sort_values(["token", "date"])
    day["risk_today"] = ((day["spo2_min"] < SPO2_LIMIT) | (day["systolic_bp_max"] >= BP_LIMIT)).astype(int)

    patient = day.groupby("token")
    for v in VITALS:
        # shift(1) first, so today is not inside its own average
        day[f"{v}_before"] = patient[v].transform(lambda s: s.shift(1).rolling(7, min_periods=1).mean())
        day[f"{v}_change"] = day[v] - day[f"{v}_before"]

    # The answer: tomorrow's risk. Only when the next row really is the next day.
    day["target_date"] = day["date"] + pd.Timedelta(days=1)
    next_day_exists = patient["date"].shift(-1) == day["target_date"]
    day["risk_next_day"] = patient["risk_today"].shift(-1).where(next_day_exists)
    return day


def models() -> dict:
    return {
        "Logistic regression": make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=1000)),
        "Random forest": RandomForestClassifier(300, min_samples_leaf=10, class_weight="balanced", random_state=0, n_jobs=-1),
    }


def score(actual: pd.Series, flagged: pd.Series) -> dict:
    tp = int(((flagged == 1) & (actual == 1)).sum())
    fp = int(((flagged == 1) & (actual == 0)).sum())
    fn = int(((flagged == 0) & (actual == 1)).sum())
    tn = int(((flagged == 0) & (actual == 0)).sum())
    return {"Caught (TP)": tp, "False alarms (FP)": fp, "Missed (FN)": fn, "Correct no-risk (TN)": tn,
            "Recall": tp / max(tp + fn, 1), "Precision": tp / max(tp + fp, 1), "Accuracy": (tp + tn) / len(actual)}


def choose(train: pd.DataFrame) -> tuple[str, dict]:
    """Pick the model on the last part of the training period, so the test days stay unseen."""
    early, late = train[train["target_date"] < VALIDATE_FROM], train[train["target_date"] >= VALIDATE_FROM]
    recall = {}
    for name, model in models().items():
        flagged = pd.Series(model.fit(early[FEATURES], early["risk_next_day"]).predict(late[FEATURES]), late.index)
        recall[name] = score(late["risk_next_day"], flagged)["Recall"]
    return max(recall, key=recall.get), recall


def what_changed(row: pd.Series) -> str:
    """Plain facts about the day for the clinician. This is not the model's own reasoning."""
    parts = []
    if row["risk_today"]:
        parts.append("crossed the limit today")
    if row["spo2_change"] <= -0.5:
        parts.append(f"SpO2 down {-row['spo2_change']:.1f} from own average")
    if row["heart_rate_change"] >= 3:
        parts.append(f"heart rate up {row['heart_rate_change']:.0f}")
    if not row["risk_today"] and row["spo2_min"] < SPO2_LIMIT + 1.5:
        parts.append(f"lowest SpO2 {row['spo2_min']:.1f}, close to the limit")
    return "; ".join(parts) or "combination of small changes"


def predict_own(raw: pd.DataFrame, model) -> tuple[pd.DataFrame, pd.DataFrame, list]:
    """Score the latest day of each patient in data the user typed or uploaded. Nothing is saved."""
    readings, gaps = clean(raw[["patient_id", "timestamp"] + VITALS].dropna(subset="patient_id").astype({"patient_id": str}))
    key = phi.load_key()
    people = readings[["patient_id"]].drop_duplicates()
    safe, _ = phi.protect(readings, people, key)
    table = daily_table(safe)
    latest = table.groupby("token").tail(1).copy()
    ready = latest[FEATURES].notna().all(axis=1)
    latest.loc[ready, "score"] = model.predict_proba(latest.loc[ready, FEATURES])[:, 1] if ready.any() else []
    latest["patient"] = latest["token"].map({phi.token(p, key): p for p in people["patient_id"]})
    return latest.sort_values("score", ascending=False), table, gaps


def run() -> dict:
    raw = pd.read_csv(HERE / "data" / "hss_patient_readings.csv.gz")
    readings, gaps = clean(raw)
    people = phi.make_fake_phi(readings[["patient_id", "age"]].drop_duplicates("patient_id"))
    safe, vault = phi.protect(readings, people, phi.load_key())  # identity is gone from here on
    phi.VAULT.parent.mkdir(exist_ok=True)
    vault.to_csv(phi.VAULT, index=False)
    table = daily_table(safe)
    assert not {"patient_id", "age", *phi.PHI_COLUMNS} & set(table.columns), "PHI must not reach the model"

    first_day = table["heart_rate_before"].isna()
    no_tomorrow = table["risk_next_day"].isna()
    usable = table[~first_day & ~no_tomorrow].copy()
    usable["risk_next_day"] = usable["risk_next_day"].astype(int)
    gaps += [
        ("Systolic BP of 160 or more", int((raw["systolic_bp"] >= BP_LIMIT).sum()),
         f"Highest BP is {raw['systolic_bp'].max()}, so only SpO2 ever creates risk. Rule kept, limit reported"),
        ("Patient's first day, no earlier days to compare", int(first_day.sum()), "Not scored, must be reviewed by hand"),
        ("Last day, tomorrow unknown", int((no_tomorrow & ~first_day).sum()), "Cannot be used to train or test"),
        ("Days with fewer than 96 readings", int((table["readings"] < 96).sum()), "Kept, mostly the day of arrival or discharge"),
        ("No device ID in the file", len(raw), "A jump caused by a new device cannot be detected"),
    ]

    train = usable[usable["target_date"] < TEST_FROM]
    test = usable[usable["target_date"] >= TEST_FROM].copy()
    actual, scores = test["risk_next_day"], {}
    new_risk = (test["risk_today"] == 0) & (actual == 1)
    scores["Baseline: same as today"] = score(actual, test["risk_today"])
    scores["Baseline: same as today"]["New risk caught"] = f"0 of {int(new_risk.sum())}"
    fitted = {}
    for name, model in models().items():
        fitted[name] = model.fit(train[FEATURES], train["risk_next_day"])
        test[name] = model.predict_proba(test[FEATURES])[:, 1]
        flagged = (test[name] >= 0.5).astype(int)
        scores[name] = score(actual, flagged)
        scores[name]["New risk caught"] = f"{int(flagged[new_risk].sum())} of {int(new_risk.sum())}"

    main, validation = choose(train)
    final = test.assign(probability=test[main], flag=(test[main] >= 0.5).map({True: "Review", False: "-"}))
    final["what_changed"] = [what_changed(r) if r["flag"] == "Review" else "" for _, r in final.iterrows()]
    columns = ["target_date", "token", "spo2", "spo2_change", "heart_rate", "heart_rate_change", "systolic_bp",
               "risk_today", "probability", "flag", "what_changed", "risk_next_day"]
    number = final[columns].select_dtypes("float").columns
    final = final[columns].assign(**final[number].round(2)).sort_values(["target_date", "probability"], ascending=[True, False])

    drop = permutation_importance(fitted[main], test[FEATURES], actual, scoring="roc_auc", n_repeats=10, random_state=0)
    important = pd.Series(drop.importances_mean, FEATURES).sort_values(ascending=False)
    seen = test["token"].isin(train["token"])
    unseen = score(actual[~seen], (test.loc[~seen, main] >= 0.5).astype(int))
    limits = {t: score(actual, (test[main] >= t).astype(int)) for t in (0.3, 0.5, 0.7)}
    return {"gaps": gaps, "table": table, "scores": scores, "final": final, "train": train, "test": test, "important": important, "main": main, "model": fitted[main], "validation": validation,
            "unseen": unseen, "unseen_rows": int((~seen).sum()), "limits": limits}
