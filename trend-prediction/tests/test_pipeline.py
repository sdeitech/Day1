import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from cryptography.exceptions import InvalidTag

sys.path.insert(0, str(Path(__file__).parent.parent))
import ess  # noqa: E402
import hss  # noqa: E402
import phi  # noqa: E402

KEY = b"k" * 32


def readings(days):
    """One patient, one reading a day. Each item is (heart rate, BP, SpO2)."""
    return pd.DataFrame([{"patient_id": "P1", "timestamp": f"2025-01-{i + 1:02d} 10:00", "age": 60,
                          "heart_rate": h, "systolic_bp": b, "spo2": s} for i, (h, b, s) in enumerate(days)])


def hss_table(days):
    df, _ = hss.clean(readings(days))
    return hss.daily_table(df.assign(token="T1"))


def test_encryption_round_trip_and_tamper():
    secret = phi.encrypt("Asha Demo", "T1:name", KEY)
    assert "Asha" not in secret and secret != phi.encrypt("Asha Demo", "T1:name", KEY)
    assert phi.decrypt(secret, "T1:name", KEY) == "Asha Demo"
    with pytest.raises(InvalidTag):
        phi.decrypt(secret, "T2:name", KEY)
    with pytest.raises(InvalidTag):
        phi.decrypt(secret, "T1:name", b"x" * 32)


def test_protected_readings_have_no_identity(tmp_path, monkeypatch):
    monkeypatch.setattr(phi, "VAULT", tmp_path / "vault.csv")
    raw = readings([(80, 120, 96), (81, 121, 95)])
    safe, encrypted = phi.protect(raw, phi.make_fake_phi(raw.head(1)), KEY)
    encrypted.to_csv(phi.VAULT, index=False)
    assert set(safe.columns) == {"timestamp", "heart_rate", "systolic_bp", "spo2", "token"}
    assert safe["token"].nunique() == 1 and "P1" not in safe["token"].iloc[0]
    people, vault = phi.make_fake_phi(raw.head(1)).iloc[0], (tmp_path / "vault.csv").read_text()
    assert people["name"] not in vault and people["phone"] not in vault
    assert phi.reveal(safe["token"].iloc[0], KEY)["name"] == people["name"]


def test_hss_cleaning_counts_problems():
    raw = readings([(80, 120, 96), (81, 121, 950), (None, 120, 95)])
    df, gaps = hss.clean(pd.concat([raw, raw.head(1)]))
    counts = {name: count for name, count, _ in gaps}
    assert len(df) == 3 and counts["Duplicate rows"] == 1 and counts["Impossible values"] == 1 and counts["Missing vitals"] == 1


def test_hss_target_and_change():
    t = hss_table([(80, 120, 96), (80, 120, 94), (80, 120, 91), (80, 165, 96)])
    assert t["risk_today"].tolist() == [0, 0, 1, 1]
    assert t["risk_next_day"].tolist()[:3] == [0, 1, 1] and pd.isna(t["risk_next_day"].iloc[3])
    assert t["spo2_before"].iloc[2] == 95 and t["spo2_change"].iloc[2] == -4


def test_hss_features_do_not_see_tomorrow():
    a = hss_table([(80, 120, 96), (80, 120, 95), (80, 120, 94)])
    b = hss_table([(80, 120, 96), (80, 120, 95), (150, 200, 70)])
    pd.testing.assert_frame_equal(a.loc[:1, hss.FEATURES], b.loc[:1, hss.FEATURES])


def test_a_missing_day_is_not_called_tomorrow():
    raw = readings([(80, 120, 96), (80, 120, 95), (80, 120, 80)]).drop(index=1)
    t = hss.daily_table(hss.clean(raw)[0].assign(token="T1"))
    assert pd.isna(t["risk_next_day"].iloc[0])


def sales(last):
    dates = pd.date_range("2025-01-01", periods=40)
    return pd.DataFrame({"sale_date": dates.astype(str), "flower": "Lily", "quantity": [10] * 39 + [last], "unit_price": 2.0})


def test_ess_features_do_not_see_the_predicted_day():
    a, b = (ess.daily_table(ess.clean(sales(q))[0])[0] for q in (10, 999))
    pd.testing.assert_frame_equal(a[ess.NUMBERS], b[ess.NUMBERS])
    assert b["units_sold"].iloc[-1] == 999


def test_ess_cleaning():
    raw = pd.concat([sales(10), sales(10).tail(1), sales(10).head(1).assign(flower=" lily "), sales(10).head(1).assign(quantity=-1)])
    counts = {name: count for name, count, _ in ess.clean(raw)[1]}
    assert list(counts.values()) == [1, 1, 1]


def test_scores_match_the_worked_examples_in_the_brief():
    actual = pd.Series([1] * 117 + [0] * 991)
    flagged = pd.Series([1] * 113 + [0] * 4 + [1] * 102 + [0] * 889)
    s = hss.score(actual, flagged)
    assert (round(s["Recall"], 2), round(s["Precision"], 2), round(s["Accuracy"], 2)) == (0.97, 0.53, 0.90)
    e = ess.score(pd.Series([50, 40, 60]), pd.Series([45, 46, 56]))
    assert e["MAE (units)"] == 5 and e["WAPE"] == pytest.approx(0.10)


class Fixed:
    """Stands in for a trained model."""

    def predict_proba(self, x):
        return np.column_stack([1 - np.full(len(x), 0.7), np.full(len(x), 0.7)])

    def predict(self, x):
        return np.full(len(x), 5.0)


def test_own_patient_data(tmp_path, monkeypatch):
    monkeypatch.setattr(phi, "KEY_FILE", tmp_path / "secret.key")
    raw = pd.concat([readings([(80, 120, 96), (90, 120, 94)]), readings([(80, 120, 96)]).assign(patient_id="NEW"),
                     readings([(80, 120, 96)]).assign(timestamp="not a date")])
    latest, table, gaps = hss.predict_own(raw, Fixed())
    scores = latest.set_index("patient")["score"]
    assert scores["P1"] == 0.7 and pd.isna(scores["NEW"])
    assert "P1" not in table.to_string() and dict((g[0], g[1]) for g in gaps)["Missing or unreadable date"] == 1


def test_own_flower_data_needs_four_weeks():
    latest, history, _ = ess.predict_own(sales(10), Fixed())
    assert latest["forecast"].tolist() == [5.0] and latest["date"].iloc[0] == pd.Timestamp("2025-02-10") and len(history) == 40
    assert latest["sales_1_day_ago"].iloc[0] == 10
    assert ess.predict_own(sales(10).head(10), Fixed())[0]["forecast"].isna().all()
    assert ess.predict_own(sales(10).assign(sale_date="x"), Fixed())[0].empty


def test_dashboard_opens_without_errors():
    app = pytest.importorskip("streamlit.testing.v1").AppTest.from_file("../dashboard.py", default_timeout=180).run()
    assert not app.exception and len(app.tabs) == 7
