"""Deterministic tools. The AI decides WHICH tool to call; these functions
decide the actual result (availability, booking, weather). No AI inside."""
import json, uuid
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo
import requests

DATA = Path(__file__).parent / "appointments.json"

DOCTORS = {
    "D1": {"name": "Dr. Anita Sharma", "specialty": "General Physician"},
    "D2": {"name": "Dr. Rahul Mehta", "specialty": "Cardiologist"},
    "D3": {"name": "Dr. Priya Nair", "specialty": "Dermatologist"},
    "D4": {"name": "Dr. Vikram Rao", "specialty": "Pediatrician"},
}
SLOT_TIMES = ["09:00", "10:00", "11:00", "14:00", "15:00", "16:00"]


def _load() -> list:
    return json.loads(DATA.read_text()) if DATA.exists() else []


def _save(rows: list) -> None:
    DATA.write_text(json.dumps(rows, indent=2))


def list_doctors(specialty: str = "") -> dict:
    """Lists available doctors. Optionally filter by specialty (e.g. 'Cardiologist')."""
    docs = [{"doctor_id": k, **v} for k, v in DOCTORS.items()
            if not specialty or specialty.lower() in v["specialty"].lower()]
    return {"status": "success", "doctors": docs}


def find_available_slots(doctor_id: str, date: str) -> dict:
    """Returns free appointment times for a doctor on a date (YYYY-MM-DD)."""
    if doctor_id not in DOCTORS:
        return {"status": "error", "message": f"Unknown doctor_id {doctor_id}"}
    try:
        day = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        return {"status": "error", "message": "Date must be YYYY-MM-DD"}
    if day < datetime.now().date():
        return {"status": "error", "message": "Date is in the past"}
    if day.weekday() == 6:
        return {"status": "success", "slots": [], "message": "Clinic closed on Sunday"}
    taken = {a["time"] for a in _load()
             if a["doctor_id"] == doctor_id and a["date"] == date and a["status"] == "booked"}
    return {"status": "success", "doctor": DOCTORS[doctor_id]["name"], "date": date,
            "slots": [t for t in SLOT_TIMES if t not in taken]}


def book_appointment(doctor_id: str, date: str, time: str, patient_name: str, phone: str) -> dict:
    """Books an appointment. Only call AFTER the user has confirmed doctor, date, time,
    name and phone. Returns a booking_id."""
    avail = find_available_slots(doctor_id, date)
    if avail["status"] != "success":
        return avail
    if time not in avail["slots"]:
        return {"status": "error", "message": f"{time} is not available. Free: {avail['slots']}"}
    if not patient_name.strip() or len("".join(c for c in phone if c.isdigit())) < 10:
        return {"status": "error", "message": "Valid patient name and 10-digit phone required"}
    rows = _load()
    booking = {"booking_id": "APT-" + uuid.uuid4().hex[:6].upper(), "doctor_id": doctor_id,
               "doctor": DOCTORS[doctor_id]["name"], "date": date, "time": time,
               "patient_name": patient_name.strip(), "phone": phone, "status": "booked"}
    rows.append(booking)
    _save(rows)
    return {"status": "success", "booking": booking}


def get_my_appointments(phone: str) -> dict:
    """Lists appointments for a patient phone number."""
    return {"status": "success",
            "appointments": [a for a in _load() if a["phone"] == phone]}


def cancel_appointment(booking_id: str) -> dict:
    """Cancels an appointment by booking_id. Only call after the user confirms."""
    rows = _load()
    for a in rows:
        if a["booking_id"] == booking_id.upper():
            if a["status"] == "cancelled":
                return {"status": "error", "message": "Already cancelled"}
            a["status"] = "cancelled"
            _save(rows)
            return {"status": "success", "booking": a}
    return {"status": "error", "message": "Booking not found"}


def get_weather(city: str) -> dict:
    """Current weather and 3-day forecast for a city (free Open-Meteo API, no key)."""
    try:
        geo = requests.get("https://geocoding-api.open-meteo.com/v1/search",
                           params={"name": city, "count": 1}, timeout=10).json()
        if not geo.get("results"):
            return {"status": "error", "message": f"City '{city}' not found"}
        g = geo["results"][0]
        w = requests.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": g["latitude"], "longitude": g["longitude"],
            "current": "temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code",
            "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max",
            "forecast_days": 3, "timezone": "auto"}, timeout=10).json()
        return {"status": "success", "city": f"{g['name']}, {g.get('country', '')}",
                "current": w["current"], "daily": w["daily"]}
    except requests.RequestException as e:
        return {"status": "error", "message": f"Weather service unavailable: {e}"}


def get_current_datetime(timezone: str = "Asia/Kolkata") -> dict:
    """Current date, weekday and time in an IANA timezone. Use it to resolve 'tomorrow', 'next Monday'."""
    try:
        now = datetime.now(ZoneInfo(timezone))
    except Exception:
        return {"status": "error", "message": f"Unknown timezone {timezone}"}
    return {"status": "success", "date": now.strftime("%Y-%m-%d"),
            "weekday": now.strftime("%A"), "time": now.strftime("%H:%M"),
            "tomorrow": (now + timedelta(days=1)).strftime("%Y-%m-%d")}


def calculate(expression: str) -> dict:
    """Safely evaluates a basic math expression, e.g. '1200*0.18' (for bills, tips, doses)."""
    if not set(expression) <= set("0123456789+-*/(). %"):
        return {"status": "error", "message": "Only numbers and + - * / ( ) % allowed"}
    try:
        return {"status": "success", "result": eval(expression, {"__builtins__": {}}, {})}
    except Exception as e:
        return {"status": "error", "message": str(e)}
