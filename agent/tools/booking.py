"""Tools for the appointment-booking specialist."""

from datetime import datetime


from agent import store

SERVICES = {
    "consultation": 30,
    "haircut": 45,
    "dental checkup": 30,
    "massage": 60,
}
OPEN_HOUR, CLOSE_HOUR = 9, 18  # 9:00 to 18:00
TABLE = "appointments"


def _parse(date: str, time: str) -> datetime:
    return datetime.strptime(f"{date} {time}", "%Y-%m-%d %H:%M")


def list_services() -> str:
    """List the services that can be booked and how long each one takes."""
    return "\n".join(f"- {name}: {mins} min" for name, mins in SERVICES.items())


def check_availability(date: str) -> str:
    """Show free hourly slots on a date.

    Args:
        date: Date as YYYY-MM-DD.
    """
    try:
        datetime.strptime(date, "%Y-%m-%d")
    except ValueError:
        return "Invalid date. Use YYYY-MM-DD."
    taken = {a["time"] for a in store.load(TABLE) if a["date"] == date and a["status"] == "booked"}
    free = [f"{h:02d}:00" for h in range(OPEN_HOUR, CLOSE_HOUR) if f"{h:02d}:00" not in taken]
    return f"Free slots on {date}: {', '.join(free)}" if free else f"No free slots on {date}."


def book_appointment(customer_name: str, phone: str, service: str, date: str, time: str) -> str:
    """Book an appointment.

    Args:
        customer_name: Customer's full name.
        phone: Customer's phone number.
        service: One of the names from list_services.
        date: Date as YYYY-MM-DD.
        time: Start time as HH:MM, on the hour, 24-hour clock.
    """
    service = service.lower().strip()
    if service not in SERVICES:
        return f"Unknown service '{service}'. Available: {', '.join(SERVICES)}."
    try:
        when = _parse(date, time)
    except ValueError:
        return "Invalid date or time. Use YYYY-MM-DD and HH:MM."
    if when.minute != 0 or not OPEN_HOUR <= when.hour < CLOSE_HOUR:
        return f"Slots are on the hour between {OPEN_HOUR}:00 and {CLOSE_HOUR}:00."
    if when < datetime.now():
        return "That time is in the past."
    rows = store.load(TABLE)
    if any(a["date"] == date and a["time"] == time and a["status"] == "booked" for a in rows):
        return f"{date} {time} is already taken. Check availability for another slot."
    appt = {
        "id": store.next_id(rows, "APT"),
        "customer_name": customer_name,
        "phone": phone,
        "service": service,
        "date": date,
        "time": time,
        "status": "booked",
    }
    rows.append(appt)
    store.save(TABLE, rows)
    return f"Booked {appt['id']}: {service} for {customer_name} on {date} at {time}."


def find_appointments(customer_name: str) -> str:
    """Find a customer's appointments by name."""
    hits = [a for a in store.load(TABLE) if a["customer_name"].lower() == customer_name.lower()]
    if not hits:
        return f"No appointments for {customer_name}."
    return "\n".join(f"{a['id']}: {a['service']} {a['date']} {a['time']} ({a['status']})" for a in hits)


def cancel_appointment(appointment_id: str) -> str:
    """Cancel an appointment by its id, e.g. APT-0001."""
    rows = store.load(TABLE)
    for a in rows:
        if a["id"] == appointment_id:
            if a["status"] == "cancelled":
                return f"{appointment_id} is already cancelled."
            a["status"] = "cancelled"
            store.save(TABLE, rows)
            return f"Cancelled {appointment_id}."
    return f"No appointment {appointment_id}."


TOOLS = [list_services, check_availability, book_appointment, find_appointments, cancel_appointment]
