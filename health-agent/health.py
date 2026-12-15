"""Health logic: dose schedule, missed doses, weekly report and suggestions.

Everything here is plain code, so the numbers are never invented by a model.
"""

import sqlite3
from datetime import date, datetime, timedelta

from db import connect

EARLY = timedelta(minutes=60)  # a dose can be marked this long before its time
LATE = timedelta(minutes=60)  # after this it counts as missed

VITALS = {
    "bp_systolic": ("Upper BP", "mmHg", 60, 260),
    "bp_diastolic": ("Lower BP", "mmHg", 30, 160),
    "sugar_fasting": ("Fasting sugar", "mg/dL", 30, 600),
    "sleep_hours": ("Sleep", "hours", 0, 24),
    "steps": ("Steps", "steps", 0, 100000),
}


# ---------- medicines and doses ----------

def doses(first: date, last: date, now: datetime | None = None) -> list[dict]:
    """Every scheduled dose between two dates, with its status."""
    now = now or datetime.now()
    with connect() as con:
        medicines = con.execute("SELECT * FROM medicines").fetchall()
        taken = {
            (r["medicine_id"], r["date"], r["time"]): r["taken_at"]
            for r in con.execute("SELECT * FROM doses_taken WHERE date BETWEEN ? AND ?", (str(first), str(last)))
        }
    result = []
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        for med in medicines:
            for time in med["times"].split(","):
                at = datetime.fromisoformat(f"{day}T{time}")
                if at < datetime.fromisoformat(med["start_at"]):
                    continue
                if med["stopped_at"] and at > datetime.fromisoformat(med["stopped_at"]):
                    continue
                taken_at = taken.get((med["id"], str(day), time))
                if taken_at:
                    status = "taken"
                elif now < at - EARLY:
                    status = "upcoming"
                elif now <= at + LATE:
                    status = "due"
                else:
                    status = "missed"
                result.append({
                    "medicine_id": med["id"], "name": med["name"], "dose": med["dose"], "purpose": med["purpose"],
                    "instructions": med["instructions"], "date": str(day), "time": time, "status": status,
                    "taken_at": taken_at,
                })
    return sorted(result, key=lambda d: (d["date"], d["time"], d["name"]))


def today(now: datetime | None = None) -> list[dict]:
    now = now or datetime.now()
    return doses(now.date(), now.date(), now)


def missed(days: int = 7, now: datetime | None = None) -> list[dict]:
    now = now or datetime.now()
    found = doses(now.date() - timedelta(days=days - 1), now.date(), now)
    return [d for d in reversed(found) if d["status"] == "missed"]


def mark_taken(medicine: str | int, time: str | None = None, now: datetime | None = None) -> dict:
    """Record one of today's doses. Refuses repeats and doses that are too early."""
    now = now or datetime.now()
    key = str(medicine).strip().lower()
    matches = [d for d in today(now) if key in (str(d["medicine_id"]), d["name"].lower())]
    if time:
        matches = [d for d in matches if d["time"] == time]
    if not matches:
        raise ValueError(f"No dose of {medicine} is scheduled today" + (f" at {time}." if time else "."))

    open_doses = [d for d in matches if d["status"] in ("due", "missed")]
    if not open_doses:
        done = [d for d in matches if d["status"] == "taken"]
        coming = [d for d in matches if d["status"] == "upcoming"]
        if coming:
            raise ValueError(f"{coming[0]['name']} is next scheduled at {coming[0]['time']}. It is too early to mark it.")
        raise ValueError(f"{done[-1]['name']} ({done[-1]['time']}) is already marked as taken. Do not take it again.")

    # A dose due now wins over one missed earlier today.
    dose = next((d for d in open_doses if d["status"] == "due"), open_doses[-1])
    with connect() as con:
        con.execute(
            "INSERT INTO doses_taken VALUES (?,?,?,?)",
            (dose["medicine_id"], dose["date"], dose["time"], now.isoformat(timespec="seconds")),
        )
    return {**dose, "status": "taken", "was_late": dose["status"] == "missed"}


def add_medicine(name: str, dose: str, purpose: str, instructions: str, times: list[str]) -> None:
    clean = sorted({datetime.strptime(t, "%H:%M").strftime("%H:%M") for t in times})
    if not clean:
        raise ValueError("Add at least one time.")
    with connect() as con:
        con.execute(
            "INSERT INTO medicines (name, dose, purpose, instructions, times, start_at) VALUES (?,?,?,?,?,?)",
            (name, dose, purpose, instructions, ",".join(clean), datetime.now().isoformat(timespec="seconds")),
        )


def active_medicines() -> list[dict]:
    with connect() as con:
        return [dict(r) for r in con.execute("SELECT * FROM medicines WHERE stopped_at IS NULL ORDER BY times")]


def stop_medicine(medicine_id: int) -> None:
    """Remove from the schedule but keep the history, so old reports stay correct."""
    with connect() as con:
        con.execute(
            "UPDATE medicines SET stopped_at = ? WHERE id = ? AND stopped_at IS NULL",
            (datetime.now().isoformat(timespec="seconds"), medicine_id),
        )


# ---------- vitals ----------

def log_vitals(values: dict[str, float], now: datetime | None = None) -> dict:
    """Save today's readings. A second reading on the same day replaces the first."""
    now = now or datetime.now()
    if not values:
        raise ValueError("No reading given.")
    for kind, value in values.items():
        if kind not in VITALS:
            raise ValueError(f"Unknown reading: {kind}")
        label, unit, low, high = VITALS[kind]
        if not low <= value <= high:
            raise ValueError(f"{label} must be between {low} and {high} {unit}.")
    if ("bp_systolic" in values) != ("bp_diastolic" in values):
        raise ValueError("Enter both BP numbers, for example 120/80.")
    if "bp_systolic" in values and values["bp_systolic"] <= values["bp_diastolic"]:
        raise ValueError("The upper BP number must be higher than the lower one.")
    with connect() as con:
        con.executemany("INSERT OR REPLACE INTO vitals VALUES (?,?,?)", [(str(now.date()), k, v) for k, v in values.items()])
    return {"saved": values, "alerts": urgent_readings(values)}


def urgent_readings(values: dict[str, float]) -> list[str]:
    """Single readings that should not wait for a weekly report."""
    alerts = []
    if values.get("bp_systolic", 0) >= 180 or values.get("bp_diastolic", 0) >= 120:
        alerts.append("BP is very high. Rest 5 minutes and measure again. If it is still this high, get medical help "
                      "today. With chest pain, breathlessness, weakness or confusion, call emergency now.")
    sugar = values.get("sugar_fasting")
    if sugar is not None and sugar < 70:
        alerts.append("Sugar is low. If you can swallow, take fast sugar (juice, glucose) now and check again in "
                      "15 minutes. If you feel confused or faint, call emergency.")
    if sugar is not None and sugar >= 300:
        alerts.append("Sugar is very high. Contact a doctor today. With vomiting, drowsiness or fast breathing, call emergency.")
    return alerts


def vitals_between(first: date, last: date) -> dict[str, dict[str, float]]:
    with connect() as con:
        rows = con.execute("SELECT * FROM vitals WHERE date BETWEEN ? AND ? ORDER BY date", (str(first), str(last))).fetchall()
    result: dict[str, dict[str, float]] = {kind: {} for kind in VITALS}
    for r in rows:
        result[r["kind"]][r["date"]] = r["value"]
    return result


def _average(values) -> float | None:
    values = list(values)
    return round(sum(values) / len(values), 1) if values else None


# ---------- weekly report ----------

def weekly_report(now: datetime | None = None) -> dict:
    now = now or datetime.now()
    last, first = now.date(), now.date() - timedelta(days=6)
    all_doses = [d for d in doses(first, last, now) if d["status"] in ("taken", "missed")]
    this_week = vitals_between(first, last)
    last_week = vitals_between(first - timedelta(days=7), first - timedelta(days=1))

    days = []
    for offset in range(7):
        day = str(first + timedelta(days=offset))
        days.append({
            "date": day,
            "taken": sum(d["date"] == day and d["status"] == "taken" for d in all_doses),
            "missed": sum(d["date"] == day and d["status"] == "missed" for d in all_doses),
            **{kind: this_week[kind].get(day) for kind in VITALS},
        })

    medicines = []
    for name in sorted({d["name"] for d in all_doses}):
        mine = [d for d in all_doses if d["name"] == name]
        taken = sum(d["status"] == "taken" for d in mine)
        medicines.append({"name": name, "taken": taken, "total": len(mine), "percent": round(100 * taken / len(mine))})

    taken = sum(d["status"] == "taken" for d in all_doses)
    report = {
        "from": str(first), "to": str(last),
        "taken": taken, "total": len(all_doses),
        "adherence": round(100 * taken / len(all_doses)) if all_doses else None,
        "days": days, "medicines": medicines,
        "missed": [d for d in reversed(all_doses) if d["status"] == "missed"],
        "averages": {
            kind: {"label": VITALS[kind][0], "unit": VITALS[kind][1],
                   "now": _average(this_week[kind].values()), "before": _average(last_week[kind].values())}
            for kind in VITALS
        },
    }
    report["suggestions"] = suggestions(report)
    return report


def suggestions(report: dict) -> list[dict]:
    """Rule-based findings. Each one carries the evidence it came from."""
    avg = {k: v["now"] for k, v in report["averages"].items()}
    found = []

    def add(level, title, evidence, advice):
        found.append({"level": level, "title": title, "evidence": evidence, "advice": advice})

    for day in report["days"]:
        readings = {k: day[k] for k in ("bp_systolic", "bp_diastolic", "sugar_fasting") if day[k] is not None}
        for alert in urgent_readings(readings):
            add("high", f"Urgent reading on {day['date']}", ", ".join(f"{VITALS[k][0]} {v:g}" for k, v in readings.items()), alert)

    if avg["bp_systolic"] and avg["bp_diastolic"]:
        evidence = f"7-day average {avg['bp_systolic']:.0f}/{avg['bp_diastolic']:.0f} mmHg"
        if avg["bp_systolic"] >= 140 or avg["bp_diastolic"] >= 90:
            add("high", "Blood pressure is high", evidence, "Book a doctor visit this week. Cut down salt and measure at the same time daily.")
        elif avg["bp_systolic"] >= 130 or avg["bp_diastolic"] >= 80:
            add("watch", "Blood pressure is above the usual 130/80 target", evidence, "Reduce salt, take BP medicine on time, and show this report at your next visit.")

    if avg["sugar_fasting"]:
        evidence = f"7-day average {avg['sugar_fasting']:.0f} mg/dL"
        if avg["sugar_fasting"] >= 126:
            add("high", "Fasting sugar is high", evidence, "Ask your doctor about an HbA1c test. Avoid sweet drinks and walk after dinner.")
        elif avg["sugar_fasting"] >= 100:
            add("watch", "Fasting sugar is slightly high", evidence, "Cut sugary drinks and refined carbs, and walk 20-30 minutes after dinner.")

    if report["adherence"] is not None and report["adherence"] < 90:
        worst = min(report["medicines"], key=lambda m: m["percent"])
        times = [d["time"] for d in report["missed"] if d["name"] == worst["name"]]
        usual = max(set(times), key=times.count)
        add("watch", f"{worst['name']} is missed most often", f"{worst['taken']} of {worst['total']} doses taken, mostly missed at {usual}",
            f"Turn on reminders and keep the strip where you are at {usual}. Do not double the next dose.")

    # Compare BP on days the BP medicine was missed with days it was taken.
    bp_missed = {d["date"] for d in report["missed"] if d["purpose"].lower() == "blood pressure"}
    on_missed = [d["bp_systolic"] for d in report["days"] if d["bp_systolic"] and d["date"] in bp_missed]
    on_taken = [d["bp_systolic"] for d in report["days"] if d["bp_systolic"] and d["date"] not in bp_missed]
    if on_missed and on_taken and _average(on_missed) - _average(on_taken) >= 5:
        add("watch", "BP was higher on days the BP medicine was missed",
            f"Upper BP {_average(on_missed):.0f} on {len(on_missed)} missed day(s), {_average(on_taken):.0f} on other days",
            "These may be linked, but it is only a few days of data. Share it with your doctor.")

    if avg["sleep_hours"] and avg["sleep_hours"] < 7:
        add("info", "Sleep is short", f"7-day average {avg['sleep_hours']:.1f} hours", "Aim for 7-8 hours. Poor sleep can push up BP and sugar.")
    if avg["steps"] and avg["steps"] < 5000:
        add("info", "Activity is low", f"7-day average {avg['steps']:,.0f} steps", "Add one 15-minute walk a day this week.")
    return sorted(found, key=lambda s: ("high", "watch", "info").index(s["level"]))


# ---------- hospitals and booking (sample data) ----------

HOSPITALS = [
    {"id": "h1", "name": "Sample City Government Hospital", "distance_km": 3.2, "fee": 10, "emergency": True, "specialities": ["general", "heart", "diabetes", "bone"], "slots": ["09:30", "11:00"]},
    {"id": "h2", "name": "Sample CarePlus Clinic", "distance_km": 1.1, "fee": 400, "emergency": False, "specialities": ["general", "diabetes"], "slots": ["10:00", "12:30", "18:00"]},
    {"id": "h3", "name": "Sample LifeLine Hospital", "distance_km": 2.4, "fee": 700, "emergency": True, "specialities": ["general", "heart", "bone"], "slots": ["10:30", "16:00"]},
    {"id": "h4", "name": "Sample Heart & Sugar Centre", "distance_km": 4.8, "fee": 1000, "emergency": False, "specialities": ["heart", "diabetes"], "slots": ["11:30", "17:00"]},
    {"id": "h5", "name": "Sample Metro Multispeciality", "distance_km": 5.5, "fee": 1500, "emergency": True, "specialities": ["general", "heart", "diabetes", "bone"], "slots": ["09:00", "13:00", "19:00"]},
]


def find_hospitals(budget: int | None = None, speciality: str | None = None, now: datetime | None = None) -> dict:
    """Match hospitals to a budget, using tomorrow's free slots."""
    day = str(((now or datetime.now()) + timedelta(days=1)).date())
    with connect() as con:
        booked = {(r["hospital_id"], r["slot"]) for r in con.execute("SELECT * FROM bookings WHERE date = ?", (day,))}
    options = []
    for h in HOSPITALS:
        slots = [s for s in h["slots"] if (h["id"], s) not in booked]
        if slots and (not speciality or speciality in h["specialities"]):
            options.append({**h, "slots": slots, "date": day, "in_budget": budget is None or h["fee"] <= budget})
    matches = sorted((h for h in options if h["in_budget"]), key=lambda h: h["distance_km"])
    cheapest = min(options, key=lambda h: h["fee"], default=None)
    return {"sample_data": True, "budget": budget, "speciality": speciality, "matches": matches,
            "cheapest_if_none": None if matches else cheapest}


def book(hospital_id: str, day: str, slot: str, now: datetime | None = None) -> dict:
    """Save a demo booking. The fee and slot are checked here, not trusted from the page."""
    hospital = next((h for h in HOSPITALS if h["id"] == hospital_id), None)
    if not hospital or slot not in hospital["slots"]:
        raise ValueError("That hospital or slot does not exist.")
    if date.fromisoformat(day) <= (now or datetime.now()).date():
        raise ValueError("Please choose a future date.")
    try:
        with connect() as con:
            booking_id = con.execute(
                "INSERT INTO bookings (hospital_id, hospital, date, slot, fee) VALUES (?,?,?,?,?)",
                (hospital_id, hospital["name"], day, slot, hospital["fee"]),
            ).lastrowid
    except sqlite3.IntegrityError:
        raise ValueError("That slot was just taken. Please choose another one.")
    return {"id": booking_id, "hospital": hospital["name"], "date": day, "slot": slot, "fee": hospital["fee"]}


def bookings() -> list[dict]:
    with connect() as con:
        return [dict(r) for r in con.execute("SELECT * FROM bookings ORDER BY date, slot")]


def cancel_booking(booking_id: int) -> None:
    with connect() as con:
        con.execute("DELETE FROM bookings WHERE id = ?", (booking_id,))
