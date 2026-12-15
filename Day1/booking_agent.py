"""
Multi-Domain Booking Agent (MVP) - AI-powered CLI chatbot (uses Groq)

One chat handles two types of bookings:
  1. Doctor Appointment  -> book, reschedule, track, cancel
  2. Flower Booking      -> book, change address, track, cancel

How the AI is used:
  The AI (on Groq) reads the user's message (free text, e.g. "need a dentist tomorrow at 11am
  for Ravi") and returns JSON: domain, action, booking ID and any details it found.
  Python then asks only for the missing details, validates them and saves the booking.

Run:
  Put GROQ_API_KEY=your-key in a .env file next to this script
  (get a key from https://console.groq.com), then:
  python3 booking_agent.py

Without GROQ_API_KEY the bot still works, using simple keyword matching.
"""

import json
import os
import re
import urllib.error
import urllib.request
from datetime import date, datetime
from pathlib import Path

HERE = Path(__file__).parent
DATA_FILE = HERE / "bookings.json"


def load_env_file(path):
    """Read KEY=value lines from .env into the environment (no extra library)."""
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env_file(HERE / ".env")

GROQ_API_KEY = os.environ.get("GROQ_API_KEY")
GROQ_MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"

DOCTORS = {
    "1": "Dr. Sharma (General Physician)",
    "2": "Dr. Mehta (Dentist)",
    "3": "Dr. Khan (Skin Specialist)",
    "4": "Dr. Iyer (Heart Specialist)",
}

FLOWERS = {
    "1": ("Rose", 20),
    "2": ("Lily", 30),
    "3": ("Tulip", 40),
    "4": ("Sunflower", 25),
}


# ---------------- Storage (bookings.json) ----------------

def load_bookings():
    if DATA_FILE.exists():
        return json.loads(DATA_FILE.read_text())
    return {}


def save_bookings(bookings):
    DATA_FILE.write_text(json.dumps(bookings, indent=2))


def new_id(bookings, prefix):
    count = sum(1 for k in bookings if k.startswith(prefix)) + 1
    return f"{prefix}-{1000 + count}"


# ---------------- AI: understand the message with Groq ----------------

SYSTEM_PROMPT = """You are the understanding layer of a booking chatbot.
Today's date is {today}.

The bot supports two domains:
- "doctor": actions "book", "reschedule", "track", "cancel"
- "flower": actions "book", "change_address", "track", "cancel"

Doctors (use the number):
{doctors}

Flowers (use the number):
{flowers}

Read the user's message and reply with ONLY a JSON object with these keys
(use null for anything the user did not say; never guess):
{{
  "domain": "doctor" | "flower" | null,
  "action": "book" | "reschedule" | "change_address" | "track" | "cancel" | null,
  "booking_id": "DOC-1001" style ID or null,
  "name": patient or customer name or null,
  "doctor": doctor number as a string ("1"-"4") or null,
  "flower": flower number as a string ("1"-"4") or null,
  "quantity": integer or null,
  "address": delivery address or null,
  "date": "YYYY-MM-DD" (convert words like "tomorrow" using today's date) or null,
  "time": "HH:MM" 24-hour (e.g. "5pm" -> "17:00") or null
}}
Pick the doctor by specialty too (e.g. "dentist" or "tooth pain" -> "2")."""


def ask_ai(system, user):
    """Send one chat request to Groq and return the reply text."""
    body = json.dumps({
        "model": GROQ_MODEL,
        "temperature": 0,
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
    }).encode()
    request = urllib.request.Request(GROQ_URL, data=body, headers={
        "Authorization": f"Bearer {GROQ_API_KEY}",
        "User-Agent": "booking-agent/1.0",
        "Content-Type": "application/json",
    })
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())["choices"][0]["message"]["content"]


def understand_with_ai(text):
    system = SYSTEM_PROMPT.format(
        today=date.today().isoformat(),
        doctors="\n".join(f"{k}. {v}" for k, v in DOCTORS.items()),
        flowers="\n".join(f"{k}. {v[0]}" for k, v in FLOWERS.items()),
    )
    reply = ask_ai(system, text)
    match = re.search(r"\{.*\}", reply, re.DOTALL)  # pull the JSON out of the reply
    return json.loads(match.group(0)) if match else {}


# ---------------- Fallback: keyword matching (no API key) ----------------

def has_word(text, words):
    # match at the start of a word, so "dr" does not match inside "address"
    return any(re.search(r"\b" + re.escape(w), text) for w in words)


def detect_domain(text):
    if has_word(text, ["doctor", "appointment", "dr", "checkup", "clinic", "doc-"]):
        return "doctor"
    if has_word(text, ["flower", "rose", "lily", "tulip", "sunflower", "bouquet", "flw-"]):
        return "flower"
    return None


def detect_action(text):
    if has_word(text, ["cancel"]):
        return "cancel"
    if has_word(text, ["reschedule", "change time", "change date", "shift"]):
        return "reschedule"
    if has_word(text, ["address"]):
        return "change_address"
    if has_word(text, ["track", "status"]):
        return "track"
    if has_word(text, ["book", "order", "want", "need", "send"]):
        return "book"
    return None


def find_booking_id(text):
    match = re.search(r"\b(doc|flw)-\d+\b", text, re.IGNORECASE)
    return match.group(0).upper() if match else None


def understand_with_keywords(text):
    text = text.lower()
    return {"domain": detect_domain(text), "action": detect_action(text),
            "booking_id": find_booking_id(text)}


def understand(text):
    """Use the AI if a key is set; if not (or if the call fails), use keywords."""
    if GROQ_API_KEY:
        try:
            info = understand_with_ai(text)
            print(f"   (AI understood: {json.dumps({k: v for k, v in info.items() if v})})")
            return info
        except (urllib.error.URLError, KeyError, ValueError, TimeoutError) as error:
            print(f"   (AI unavailable: {error}. Using keyword matching.)")
    return understand_with_keywords(text)


# ---------------- Validation ----------------
# Each check returns the cleaned value, or None if it is invalid.

def valid_date(value):
    try:
        d = datetime.strptime(str(value), "%Y-%m-%d").date()
    except ValueError:
        print("Bot: Invalid date format. Example: 2026-12-20")
        return None
    if d < date.today():
        print("Bot: That date is in the past. Please enter today or a future date.")
        return None
    return value


def valid_time(value):
    try:
        t = datetime.strptime(str(value), "%H:%M")
    except ValueError:
        print("Bot: Invalid time format. Example: 10:30")
        return None
    if not 9 <= t.hour < 18:
        print("Bot: The clinic is open from 09:00 to 18:00.")
        return None
    return value


def valid_number(value):
    if str(value).isdigit() and int(value) > 0:
        return int(value)
    print("Bot: Please enter a positive number.")
    return None


def valid_text(value):
    if value and str(value).strip():
        return str(value).strip()
    print("Bot: This field cannot be empty.")
    return None


# ---------------- Asking for details ----------------

def ask(question):
    return input(f"Bot: {question}\nYou: ").strip()


def get_field(info, key, question, check):
    """Use the value the AI already found; otherwise ask until it is valid."""
    if info.get(key) is not None:
        value = check(info[key])
        if value is not None:
            return value
    while True:
        value = check(ask(question))
        if value is not None:
            return value


def get_choice(info, key, question, options):
    if str(info.get(key)) in options:
        return options[str(info[key])]
    for k, v in options.items():
        label = f"{v[0]} (Rs {v[1]}/flower)" if isinstance(v, tuple) else v
        print(f"   {k}. {label}")
    while True:
        answer = ask(question)
        if answer in options:
            return options[answer]
        print("Bot: Invalid option. Please choose a number from the list.")


def get_booking(bookings, info, prefix):
    booking_id = (info.get("booking_id") or
                  ask(f"Please enter your booking ID (e.g. {prefix}-1001)")).upper()
    booking = bookings.get(booking_id)
    if not booking or not booking_id.startswith(prefix):
        print(f"Bot: Booking ID '{booking_id}' not found.")
        return None, None
    return booking_id, booking


def show(booking_id, booking):
    print(f"\n   ----- Booking {booking_id} -----")
    for key, value in booking.items():
        print(f"   {key.replace('_', ' ').title():<14}: {value}")
    print("   ------------------------------\n")


# ---------------- Doctor Appointment flows ----------------

def doctor_flow(action, bookings, info):
    if action == "book":
        name = get_field(info, "name", "What is the patient's name?", valid_text)
        doctor = get_choice(info, "doctor", "Which doctor would you like to see? Choose a number:", DOCTORS)
        day = get_field(info, "date", "Which date do you want the appointment on? (YYYY-MM-DD)", valid_date)
        time = get_field(info, "time", "At what time? (HH:MM, 09:00 - 18:00)", valid_time)
        booking_id = new_id(bookings, "DOC")
        bookings[booking_id] = {"type": "Doctor Appointment", "patient": name,
                                "doctor": doctor, "date": day, "time": time, "status": "Confirmed"}
        save_bookings(bookings)
        print(f"Bot: ✅ Appointment confirmed! Booking ID: {booking_id}")
        show(booking_id, bookings[booking_id])
        return

    booking_id, booking = get_booking(bookings, info, "DOC")
    if not booking:
        return
    if action == "track":
        show(booking_id, booking)
    elif booking["status"] == "Cancelled":
        print("Bot: This appointment is already cancelled.")
    elif action == "reschedule":
        booking["date"] = get_field(info, "date", "Enter the new date (YYYY-MM-DD)", valid_date)
        booking["time"] = get_field(info, "time", "Enter the new time (HH:MM, 09:00 - 18:00)", valid_time)
        booking["status"] = "Rescheduled"
        save_bookings(bookings)
        print("Bot: ✅ Appointment rescheduled!")
        show(booking_id, booking)
    elif action == "cancel":
        booking["status"] = "Cancelled"
        save_bookings(bookings)
        print(f"Bot: ❌ Appointment {booking_id} has been cancelled.")
    else:
        print("Bot: This action is not available for doctor appointments. Try: book / reschedule / track / cancel")


# ---------------- Flower Booking flows ----------------

def flower_flow(action, bookings, info):
    if action == "book":
        name = get_field(info, "name", "What is your name?", valid_text)
        flower, price = get_choice(info, "flower", "Which flowers would you like? Choose a number:", FLOWERS)
        qty = get_field(info, "quantity", "How many flowers do you want?", valid_number)
        address = get_field(info, "address", "Enter the delivery address", valid_text)
        day = get_field(info, "date", "Which date do you want the delivery on? (YYYY-MM-DD)", valid_date)
        booking_id = new_id(bookings, "FLW")
        bookings[booking_id] = {"type": "Flower Order", "customer": name, "flower": flower,
                                "quantity": qty, "total_price": f"Rs {qty * price}",
                                "address": address, "delivery_date": day, "status": "Confirmed"}
        save_bookings(bookings)
        print(f"Bot: ✅ Flower order confirmed! Booking ID: {booking_id}")
        show(booking_id, bookings[booking_id])
        return

    booking_id, booking = get_booking(bookings, info, "FLW")
    if not booking:
        return
    if action == "track":
        show(booking_id, booking)
    elif booking["status"] == "Cancelled":
        print("Bot: This order is already cancelled.")
    elif action == "change_address":
        booking["address"] = get_field(info, "address", "Enter the new delivery address", valid_text)
        save_bookings(bookings)
        print("Bot: ✅ Address updated!")
        show(booking_id, booking)
    elif action == "cancel":
        booking["status"] = "Cancelled"
        save_bookings(bookings)
        print(f"Bot: ❌ Flower order {booking_id} has been cancelled.")
    else:
        print("Bot: This action is not available for flower orders. Try: book / change address / track / cancel")


# ---------------- Main chat loop ----------------

HELP = """
Bot: I can help you with the following:
   🏥 Doctor : "book doctor appointment", "reschedule DOC-1001",
               "track DOC-1001", "cancel DOC-1001"
   🌹 Flower : "order flowers", "change address FLW-1001",
               "track FLW-1001", "cancel FLW-1001"
   Other     : "help", "exit"
"""


def main():
    print("=" * 55)
    print("   🤖 Multi-Domain Booking Agent (MVP)")
    print("   🏥 Doctor Appointment   |   🌹 Flower Booking")
    print("=" * 55)
    if GROQ_API_KEY:
        print(f"   AI mode: ON (Groq model: {GROQ_MODEL})")
        print('   Try: "book a dentist for Ravi tomorrow at 11am"')
    else:
        print("   AI mode: OFF (set GROQ_API_KEY to use AI). Using keyword matching.")
    print(HELP)

    while True:
        try:
            text = input("You: ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nBot: Bye! 👋")
            break
        if not text:
            continue
        if text.lower() in ("exit", "quit", "bye"):
            print("Bot: Bye! 👋")
            break
        if text.lower() in ("help", "menu"):
            print(HELP)
            continue

        bookings = load_bookings()
        info = understand(text)
        domain, action = info.get("domain"), info.get("action")

        if not domain:
            domain = detect_domain(ask("Is this about a Doctor appointment or a Flower booking? (doctor/flower)").lower())
        if domain and not action:
            action = detect_action(ask("What would you like to do? (book / reschedule / change address / track / cancel)").lower())
        if not domain or not action:
            print("Bot: Sorry, I didn't understand. Type 'help' to see the options.")
            continue

        if domain == "doctor":
            doctor_flow(action, bookings, info)
        else:
            flower_flow(action, bookings, info)


if __name__ == "__main__":
    main()
