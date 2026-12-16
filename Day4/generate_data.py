"""Creates the synthetic CSV files. Runs automatically if they do not exist.

Mistakes are planted on purpose (missing days, duplicates, impossible values)
so the data-loading tools have something real to clean.
"""

import hashlib
import hmac
import os
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
from cryptography.fernet import Fernet
from dotenv import load_dotenv

HERE = Path(__file__).parent
HSS_CSV = HERE / "data" / "hss" / "patient_readings.csv"
ESS_CSV = HERE / "data" / "ess" / "flower_sales.csv"

# Festivals that raise flower demand (known in advance, so safe to use as a feature)
EVENTS = {
    "2025-01-01", "2025-02-14", "2025-03-08", "2025-05-11", "2025-08-09", "2025-08-27", "2025-10-02",
    "2025-10-20", "2025-12-25", "2026-01-01", "2026-02-14", "2026-03-08", "2026-05-10", "2026-08-28",
    "2026-09-14", "2026-10-20", "2026-11-08", "2026-12-25", "2027-01-01", "2027-02-14",
}


# ---------- PHI protection (HSS) ----------
def phi_key():
    """The encryption key lives in .env, never in the code or the CSV."""
    load_dotenv(HERE / ".env")
    if not os.environ.get("PHI_KEY"):
        os.environ["PHI_KEY"] = Fernet.generate_key().decode()
        with open(HERE / ".env", "a") as f:
            f.write(f"\nPHI_KEY={os.environ['PHI_KEY']}\n")
        os.chmod(HERE / ".env", 0o600)
    return os.environ["PHI_KEY"].encode()


def encrypt(text):
    return Fernet(phi_key()).encrypt(text.encode()).decode()


def decrypt(text):
    return Fernet(phi_key()).decrypt(text.encode()).decode()


def patient_code(patient_id):
    """Same patient -> same code, but the code does not reveal the patient."""
    return "PX" + hmac.new(phi_key(), patient_id.encode(), hashlib.sha256).hexdigest()[:6].upper()


# ---------- HSS ----------
def generate_hss(patients=40, days=90):
    rng = np.random.default_rng(42)
    start = date.today() - timedelta(days=days - 1)
    rows = []
    for n in range(1, patients + 1):
        pid, device = f"PT-{n:03d}", f"DEV-{n:03d}"
        code, pid_enc, dev_enc = patient_code(pid), encrypt(pid), encrypt(device)
        age = int(rng.integers(45, 88))
        spo2, sys_bp = rng.normal(96, 0.8), rng.normal(128 + (age - 45) * 0.35, 7)
        glucose, severity, rising = rng.normal(125, 18), 0.0, 0
        for d in range(days):
            # A patient sometimes gets worse over a few days, then recovers
            if rising == 0 and severity < 0.2 and rng.random() < 0.04:
                rising = int(rng.integers(4, 8))
            if rising:
                severity, rising = severity + rng.uniform(0.12, 0.28), rising - 1
            else:
                severity *= 0.75
            if rng.random() < 0.02:
                continue  # planted gap: device sent nothing this day
            for hour in (8, 14, 20):
                rows.append([code, pid_enc, dev_enc, age,
                             round(min(100, spo2 - 4.5 * severity + rng.normal(0, 0.7)), 1),
                             round(76 + 14 * severity + rng.normal(0, 5)),
                             round(sys_bp + 24 * severity + rng.normal(0, 5)),
                             round(80 + 9 * severity + rng.normal(0, 4)),
                             round(glucose + 22 * severity + rng.normal(0, 12)),
                             f"{start + timedelta(days=d)} {hour:02d}:00"])
    df = pd.DataFrame(rows, columns=["patient_code", "patient_id_encrypted", "device_id_encrypted", "age",
                                     "spo2", "heart_rate", "systolic_bp", "diastolic_bp", "glucose",
                                     "reading_time"])
    bad = rng.choice(len(df), 60, replace=False)
    df.loc[bad[:30], "spo2"] = 0            # planted: sensor fell off
    df.loc[bad[30:], "systolic_bp"] = 400   # planted: impossible reading
    df = pd.concat([df, df.sample(40, random_state=1)])  # planted: duplicates
    HSS_CSV.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(HSS_CSV, index=False)


# ---------- ESS ----------
def generate_ess(days=700):
    rng = np.random.default_rng(7)
    start = date.today() - timedelta(days=days - 1)
    flowers = {"rose": (100, 12), "lily": (45, 20), "tulip": (35, 18), "marigold": (80, 5), "orchid": (25, 35)}
    rows = []
    for flower, (base, price0) in flowers.items():
        noise = 0.0
        for d in range(days + 1):  # the extra last day is tomorrow: plan known, sales unknown
            day = start + timedelta(days=d)
            noise = 0.6 * noise + rng.normal(0, 0.07)
            promo = int(rng.random() < 0.12)
            price = round(price0 * (0.85 if promo else 1) * rng.uniform(0.97, 1.03), 2)
            demand = base * (1 + 0.15 * np.sin(2 * np.pi * day.timetuple().tm_yday / 365))  # season
            demand *= {4: 1.1, 5: 1.35, 6: 1.25}.get(day.weekday(), 1)                      # weekend
            demand *= (1.3 if promo else 1) * (1.8 if str(day) in EVENTS else 1) * (1 + noise)
            stock = round(base * 1.7 * rng.uniform(0.9, 1.1))
            sold = min(stock, max(0, round(demand)))  # cannot sell more than the stock
            rows.append([day, flower, sold if d < days else None, stock if d < days else None, promo, price])
    df = pd.DataFrame(rows, columns=["date", "flower_type", "units_sold", "opening_stock", "promotion", "price"])
    past = df[df.units_sold.notna()].index
    bad = rng.choice(past, 40, replace=False)
    df.loc[bad[:15], "units_sold"] = -1     # planted: entry mistake
    df = df.drop(bad[15:])                  # planted: missing days
    df = pd.concat([df, df[df.units_sold.notna()].sample(20, random_state=1)])  # planted: duplicates
    ESS_CSV.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(ESS_CSV, index=False)


def ensure_data():
    if not HSS_CSV.exists():
        generate_hss()
    if not ESS_CSV.exists():
        generate_ess()


if __name__ == "__main__":
    generate_hss()
    generate_ess()
    print(f"Created {HSS_CSV}\nCreated {ESS_CSV}")
