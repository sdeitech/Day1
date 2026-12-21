"""Generates the two synthetic training files described in the HSS/ESS document.
No real patients or sales. Deliberately injects the data gaps the document lists."""
import csv, math, random, sys
from datetime import date, datetime, timedelta

out = sys.argv[1]
rng = random.Random(42)

# ---------------- HSS ----------------
start, end = date(2026, 9, 1), date(2026, 11, 20)
rows = []
for p in range(1, 41):
    pid = f"P{p:03d}"
    age = rng.randint(48, 86)
    hr0, sbp0, spo0 = rng.gauss(78, 6), rng.gauss(130, 8), rng.gauss(96, 1.0)
    device = f"D{p:03d}A"
    replace_day = start + timedelta(days=rng.randint(20, 70)) if rng.random() < 0.15 else None
    # episodes: slow declines over several days
    episodes = []
    for _ in range(rng.choice([0, 1, 1, 2, 2, 3])):
        s = start + timedelta(days=rng.randint(5, 75))
        episodes.append((s, rng.randint(5, 10)))
    if pid == "P003":
        episodes = [(date(2026, 10, 1), 11), (date(2026, 11, 8), 8)]
    d = start
    while d <= end:
        if replace_day and d >= replace_day:
            device = f"D{p:03d}B"
        drift = 0.0
        for s, length in episodes:
            k = (d - s).days
            if 0 <= k < length + 3:
                drift = max(drift, min(k, length) / length if k < length else max(0, 1 - (k - length) / 3))
        for h in (8, 14, 20):
            if rng.random() < 0.05:  # missed reading
                continue
            seas = 3 if h == 14 else 0
            hr = hr0 + seas + drift * 18 + rng.gauss(0, 3)
            sbp = sbp0 + drift * 30 + rng.gauss(0, 5) + (4 if device.endswith("B") else 0)
            spo = spo0 - drift * 4.6 + rng.gauss(0, 0.6)
            r = [pid, datetime(d.year, d.month, d.day, h, rng.randint(0, 59)).strftime("%Y-%m-%d %H:%M"), device,
                 round(hr, 1), round(sbp, 1), round(min(spo, 100), 1), age,
                 round(rng.gauss(115, 18), 0), rng.randint(800, 7000) if h == 20 else ""]
            if rng.random() < 0.004: r[3] = 0          # impossible HR
            if rng.random() < 0.004: r[5] = 140        # impossible SpO2
            if rng.random() < 0.003: r[4] = 999        # impossible BP
            rows.append(r)
            if rng.random() < 0.006: rows.append(list(r))  # duplicate
        d += timedelta(days=1)
with open(f"{out}/hss_patient_readings.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["patient_id", "reading_time", "device_id", "heart_rate", "systolic_bp", "spo2", "age", "glucose", "steps"])
    w.writerows(rows)

# ---------------- ESS ----------------
diwali = [date(2025, 10, 20), date(2026, 11, 8)]
def event_for(d):
    if d.month == 2 and 11 <= d.day <= 14: return "Valentine"
    for dw in diwali:
        if 0 <= (dw - d).days <= 3: return "Diwali"
    if (d.month, d.day) in [(5, 11), (5, 10)] : return "MothersDay"
    return ""
flowers = {"Rose": 60, "Marigold": 45, "Lily": 25, "Tulip": 18, "Orchid": 12}
variants = {"Rose": ["rose", "Roses", " Rose"], "Marigold": ["marigold", "Marigolds"], "Lily": ["lily", "Lilly"], "Tulip": ["tulips"], "Orchid": ["orchid"]}
prices = {"Rose": 20, "Marigold": 8, "Lily": 35, "Tulip": 40, "Orchid": 90}
s, e = date(2025, 1, 1), date(2026, 11, 30)
srows = []
closed = {s + timedelta(days=rng.randint(0, 690)) for _ in range(6)}
d = s
while d <= e:
    if d in closed:
        d += timedelta(days=1); continue
    t = (d - s).days / 365
    for fl, base in flowers.items():
        if rng.random() < 0.004:  # lost row
            continue
        dow = d.weekday()
        mult = 1 + 0.18 * t
        mult *= {5: 1.45, 6: 1.3, 4: 1.1}.get(dow, 1.0)
        mult *= 1 + 0.15 * math.sin(2 * math.pi * (d.timetuple().tm_yday - 60) / 365)
        ev = event_for(d)
        if ev == "Valentine" and fl == "Rose": mult *= 3.2
        if ev == "Diwali" and fl == "Marigold": mult *= 3.5
        if ev == "MothersDay" and fl in ("Rose", "Lily", "Orchid"): mult *= 1.8
        promo = 1 if rng.random() < 0.05 else 0
        if promo: mult *= 1.25
        demand = max(0, round(rng.gauss(base * mult, base * mult * 0.12)))
        stock = round(base * mult * rng.uniform(0.95, 1.5))
        if rng.random() < 0.05: stock = round(demand * rng.uniform(0.7, 0.95))
        sold = min(demand, stock)
        stockout = 1 if sold >= stock else 0
        wasted = max(0, stock - sold - rng.randint(0, 5)) if rng.random() > 0.03 else ""
        price = prices[fl] * (0.85 if promo else 1.0)
        name = rng.choice(variants[fl]) if rng.random() < 0.03 else fl
        r = [d.isoformat(), name, sold, stock, stockout, promo, ev if rng.random() > 0.08 else "",
             round(price, 2) if rng.random() > 0.02 else "", wasted]
        srows.append(r)
        if rng.random() < 0.004: srows.append(list(r))
    d += timedelta(days=1)
with open(f"{out}/ess_flower_sales.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["date", "flower", "units_sold", "opening_stock", "stockout_flag", "promotion", "event", "price", "units_wasted"])
    w.writerows(srows)
print(len(rows), len(srows))
