"""Small shared checks. Tools return error text (not exceptions) so the LLM
can read the problem and ask the user for a corrected value."""
import re
from datetime import date, datetime


def parse_date(value: str) -> date | str:
    """Return a date, or an error message string."""
    try:
        d = datetime.strptime(value.strip(), "%Y-%m-%d").date()
    except ValueError:
        return f"ERROR: '{value}' is not a valid date. Use YYYY-MM-DD."
    if d < date.today():
        return f"ERROR: {d.isoformat()} is in the past. Ask the user for a future date."
    return d


def check_phone(phone: str) -> str | None:
    """Return an error message, or None if the phone looks valid."""
    digits = re.sub(r"\D", "", phone)
    if len(digits) < 10 or len(digits) > 13:
        return f"ERROR: '{phone}' does not look like a valid phone number (need 10 digits)."
    return None
