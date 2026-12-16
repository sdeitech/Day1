"""HSS: will a patient be at risk tomorrow? Plain Python + scikit-learn, no AI in this file."""

import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score, precision_score, recall_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from generate_data import HSS_CSV, ensure_data

TEST_DAYS = 21
FEATURES = {  # column -> words used to explain a flag
    "min_spo2": "lowest SpO2 today", "max_sys": "highest systolic BP today", "heart_rate": "heart rate today",
    "max_dia": "highest diastolic BP today", "glucose": "glucose today", "age": "age",
    "spo2_avg7": "7-day average SpO2", "sys_avg7": "7-day average systolic BP",
    "spo2_change": "SpO2 change vs 7-day average", "sys_change": "systolic BP change vs 7-day average",
    "risk_days7": "risk days in the last 7",
}
state = {}  # results of earlier steps, shared between the tools


def is_risk(spo2, systolic):
    return ((spo2 < 92) | (systolic >= 160)).astype(int)


def load_patient_readings():
    ensure_data()
    raw = pd.read_csv(HSS_CSV, parse_dates=["reading_time"])
    df = raw.drop_duplicates(["patient_code", "reading_time"]).copy()
    bad_spo2, bad_bp = ~df.spo2.between(50, 100), ~df.systolic_bp.between(60, 260)
    df.loc[bad_spo2, "spo2"] = None
    df.loc[bad_bp, "systolic_bp"] = None
    df["date"] = df.reading_time.dt.normalize()
    patient_days = df.patient_code.nunique() * df.date.nunique()
    state.clear()
    state["readings"] = df
    return {"patients": df.patient_code.nunique(), "readings": len(df),
            "from": str(df.date.min().date()), "to": str(df.date.max().date()),
            "data_gaps": {"duplicate_readings_removed": len(raw) - len(df),
                          "impossible_spo2_ignored": int(bad_spo2.sum()),
                          "impossible_bp_ignored": int(bad_bp.sum()),
                          "patient_days_without_readings_skipped":
                              patient_days - len(df.groupby(["patient_code", "date"]))},
            "phi": "patient and device IDs are encrypted; only patient codes are used"}


def calculate_patient_features():
    daily = state["readings"].groupby(["patient_code", "date"]).agg(
        min_spo2=("spo2", "min"), max_sys=("systolic_bp", "max"), heart_rate=("heart_rate", "mean"),
        max_dia=("diastolic_bp", "max"), glucose=("glucose", "mean"), age=("age", "first")).reset_index()
    parts = []
    for code, p in daily.groupby("patient_code"):
        p = p.set_index("date").asfreq("D")  # one row per calendar day, empty if no reading
        p["patient_code"] = code
        p["risk_today"] = is_risk(p.min_spo2, p.max_sys).where(p.min_spo2.notna() & p.max_sys.notna())
        # shift(1): the averages use only the 7 days BEFORE today
        p["spo2_avg7"] = p.min_spo2.shift(1).rolling(7, min_periods=4).mean()
        p["sys_avg7"] = p.max_sys.shift(1).rolling(7, min_periods=4).mean()
        p["spo2_change"] = p.min_spo2 - p.spo2_avg7
        p["sys_change"] = p.max_sys - p.sys_avg7
        p["risk_days7"] = p.risk_today.shift(1).rolling(7, min_periods=4).sum()
        p["risk_next_day"] = p.risk_today.shift(-1)  # the answer we want to predict
        parts.append(p.reset_index())
    df = pd.concat(parts).dropna(subset=[*FEATURES, "risk_today"])
    last_day = state["readings"].date.max()
    state["today"] = df[df.date == last_day].copy()
    known = df[df.risk_next_day.notna()].copy()
    # Split by time: the test days all come AFTER the training days
    cut = last_day - pd.Timedelta(days=TEST_DAYS)
    state["train"], state["test"] = known[known.date < cut], known[known.date >= cut]
    return {"features": list(FEATURES), "training_rows": len(state["train"]), "test_rows": len(state["test"]),
            "test_period_days": TEST_DAYS, "risk_rate_in_training": round(state["train"].risk_next_day.mean(), 3),
            "patients_ready_for_prediction": len(state["today"])}


def risk_baseline():
    """Rule: tomorrow will be the same as today."""
    today = state["today"]
    state["baseline_test"] = state["test"].risk_today
    today["baseline"] = today.risk_today.astype(int)
    return {"rule": "tomorrow = same risk status as today", "prediction_for": tomorrow(),
            "patients_at_risk": int(today.baseline.sum())}


def new_model():
    return make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=1000))


def predict_patient_risk(patient="all"):
    cols = list(FEATURES)
    # Model 1 never sees the test days, so its scores are honest
    state["ml_test"] = new_model().fit(state["train"][cols], state["train"].risk_next_day).predict(state["test"][cols])
    # Model 2 learns from all past days and predicts tomorrow
    everything = pd.concat([state["train"], state["test"]])
    model = new_model().fit(everything[cols], everything.risk_next_day)
    today = state["today"]
    today["probability"] = model.predict_proba(today[cols])[:, 1]
    today["ml"] = (today.probability >= 0.5).astype(int)
    # Why flagged: the features that pushed this patient's score up the most
    push = model[0].transform(today[cols]) * model[1].coef_[0]
    today["reasons"] = [
        [f"{FEATURES[cols[i]]}: {row[cols[i]]:.1f}" for i in p.argsort()[::-1][:3] if p[i] > 0]
        for p, (_, row) in zip(push, today.iterrows())]
    flagged = today[today.ml == 1].sort_values("probability", ascending=False)

    def row(r):
        return {"patient": r.patient_code, "probability_percent": min(99, round(r.probability * 100)),
                "model_flag": r.ml, "at_risk_today": int(r.risk_today), "reasons": r.reasons}

    if patient.lower() != "all":
        one = today[today.patient_code == patient.upper()]
        if one.empty:
            raise ValueError("No recent readings for this patient.")
        return {"model": "Logistic Regression", "prediction_for": tomorrow(), **row(next(one.itertuples()))}
    return {"model": "Logistic Regression", "prediction_for": tomorrow(), "patients_checked": len(today),
            "patients_flagged": len(flagged),
            "highest_risk_first": [row(r) for r in flagged.head(8).itertuples()]}


def evaluate_risk_predictions():
    truth = state["test"].risk_next_day.astype(int)

    def score(pred):
        tn, fp, fn, tp = confusion_matrix(truth, pred, labels=[0, 1]).ravel()
        return {"accuracy": round(accuracy_score(truth, pred), 3),
                "precision": round(precision_score(truth, pred, zero_division=0), 3),
                "recall": round(recall_score(truth, pred, zero_division=0), 3),
                "f1": round(f1_score(truth, pred, zero_division=0), 3),
                "confusion_matrix": {"true_alarm": int(tp), "false_alarm": int(fp),
                                     "missed_risk": int(fn), "correct_ok": int(tn)}}

    base, ml, today = score(state["baseline_test"].astype(int)), score(state["ml_test"]), state["today"]
    return {"same_test_rows_for_both": len(truth), "baseline": base, "logistic_regression": ml,
            "better_by_f1": "logistic_regression" if ml["f1"] > base["f1"] else "baseline",
            "better_by_recall": "logistic_regression" if ml["recall"] > base["recall"] else "baseline",
            "tomorrow": {"both_flag": int(((today.ml == 1) & (today.baseline == 1)).sum()),
                         "only_model_flags": int(((today.ml == 1) & (today.baseline == 0)).sum()),
                         "only_baseline_flags": int(((today.ml == 0) & (today.baseline == 1)).sum())}}


def tomorrow():
    return str((state["readings"].date.max() + pd.Timedelta(days=1)).date())


def output_table():
    t = state["today"].sort_values("probability", ascending=False).head(10)
    return pd.DataFrame({"patient": t.patient_code, "baseline": t.baseline, "model": t.ml,
                         "probability_%": (t.probability * 100).round().clip(upper=99).astype(int),
                         "action": t.ml.map({1: "clinical review", 0: "-"}),
                         "main_reason": [r[0] if flag and r else "-" for r, flag in zip(t.reasons, t.ml)]})
