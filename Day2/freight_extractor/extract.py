"""
Freight Inquiry Extractor - turns an unstructured shipping email into
typed, validated, traceable JSON that an agent can use safely.

Pipeline:
  1. Gate       - reject empty / too-short input (no AI call)
  2. AI (Groq)  - reads the email, returns each field as {value, evidence}
  3. Grounding  - code checks the evidence quote really is in the email
  4. Validation - code checks types and formats (phone, PIN, email, date...)
                  and converts units (tonnes -> kg, feet -> cm)
  5. Decision   - COMPLETE / NEEDS_INFO / REJECTED + follow-up questions

Run:
  python3 extract.py samples/email_complete.txt
  python3 extract.py            (paste an email, then press Ctrl+D)
"""

import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import date, datetime
from pathlib import Path

HERE = Path(__file__).parent
RESULTS_DIR = HERE / "results"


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

# Every field we extract, with a question to ask the customer if it is missing.
FIELDS = {
    "customer_name":      "What is your name?",
    "company":            "Which company are you shipping for?",
    "phone":              "What is your contact phone number?",
    "email":              "What is your contact email?",
    "origin_city":        "Which city should we pick up from?",
    "origin_pin":         "What is the PIN code of the pickup location?",
    "destination_city":   "Which city should we deliver to?",
    "destination_pin":    "What is the PIN code of the delivery location?",
    "commodity":          "What goods are you shipping?",
    "package_count":      "How many packages are there?",
    "package_type":       "What type of packages are they (boxes, pallets, drums...)?",
    "weight":             "What is the total weight of the shipment?",
    "dimensions":         "What are the package dimensions (L x W x H)?",
    "hazardous":          "Is the cargo hazardous (chemicals, flammable, batteries...)?",
    "pickup_date":        "On which date should we pick up the shipment?",
    "vehicle_type":       "Which vehicle type do you need?",
    "insurance_required": "Do you need transit insurance?",
}

# A shipment can't be quoted without these.
MANDATORY = ["customer_name", "origin_city", "destination_city", "commodity",
             "weight", "hazardous", "pickup_date"]


# ---------------- Step 1: Gate ----------------

def gate(text):
    """Cheap checks before spending an AI call."""
    words = re.findall(r"[A-Za-z]{2,}", text)
    if len(words) < 8:
        return "Input is empty or too short to be a freight inquiry."
    return None


# ---------------- Step 2: AI extraction (Groq) ----------------

SYSTEM_PROMPT = """You extract data from freight / shipping inquiry emails.
Today's date is {today}.

Return ONLY a JSON object:
{{
  "is_freight_inquiry": true or false,
  "fields": {{
    "<field name>": {{"value": ..., "evidence": "<exact quote copied from the email>"}},
    ...
  }}
}}

Fields and the value type for each:
- customer_name: string
- company: string
- phone: string, as written
- email: string
- origin_city, destination_city: string (city name only)
- origin_pin, destination_pin: string, as written
- commodity: string (what the goods are)
- package_count: integer
- package_type: string (e.g. "boxes", "pallets", "drums")
- weight: {{"amount": number, "unit": "kg" | "g" | "tonne" | "lb"}}  (total weight)
- dimensions: {{"length": number, "width": number, "height": number, "unit": "cm" | "mm" | "m" | "in" | "ft"}}
- hazardous: true or false
- pickup_date: "YYYY-MM-DD" (convert "tomorrow", "next Monday", "5th Jan" using today's date)
- vehicle_type: string (e.g. "32 ft container", "Tata Ace", "open truck")
- insurance_required: true or false

STRICT RULES:
1. Only use what the email actually says. If a field is not stated, set it to
   {{"value": null, "evidence": null}}. Never guess or assume.
2. "evidence" must be copied word-for-word from the email (short, the exact words
   that state the value). Do not paraphrase.
3. hazardous: only true/false if the email clearly says so (e.g. "non-hazardous",
   "no dangerous goods", "contains lithium batteries", "flammable"). If not
   mentioned, it is null. Do NOT assume false.
4. insurance_required: only true/false if the email clearly says so; otherwise null.
5. Include every field listed above in "fields"."""


def ask_ai(email_text):
    body = json.dumps({
        "model": GROQ_MODEL,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT.format(today=date.today().isoformat())},
            {"role": "user", "content": email_text},
        ],
    }).encode()
    request = urllib.request.Request(GROQ_URL, data=body, headers={
        "Authorization": f"Bearer {GROQ_API_KEY}",
        "Content-Type": "application/json",
        "User-Agent": "freight-extractor/1.0",
    })
    with urllib.request.urlopen(request, timeout=60) as response:
        reply = json.loads(response.read())["choices"][0]["message"]["content"]
    match = re.search(r"\{.*\}", reply, re.DOTALL)
    return json.loads(match.group(0))


# ---------------- Step 3: Grounding (is the evidence really in the email?) ----------------

def normalize(text):
    return re.sub(r"\s+", " ", str(text)).strip().lower()


def evidence_found(evidence, email_text):
    return bool(evidence) and normalize(evidence) in normalize(email_text)


# ---------------- Step 4: Validation (types, formats, units) ----------------
# Each validator returns (clean_value, problem). problem is None if the value is OK.

def v_text(value, evidence):
    if isinstance(value, str) and value.strip():
        return value.strip(), None
    return None, "must be non-empty text"


def v_phone(value, evidence):
    digits = re.sub(r"\D", "", str(value))
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if re.fullmatch(r"[6-9]\d{9}", digits):
        return "+91" + digits, None
    return None, f"'{value}' is not a valid 10-digit Indian mobile number"


def v_email(value, evidence):
    if re.fullmatch(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", str(value).strip()):
        return str(value).strip().lower(), None
    return None, f"'{value}' is not a valid email address"


def v_pin(value, evidence):
    pin = re.sub(r"\s", "", str(value))
    if re.fullmatch(r"[1-9]\d{5}", pin):
        return pin, None
    return None, f"'{value}' is not a valid 6-digit PIN code"


def v_positive_int(value, evidence):
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        return value, None
    return None, f"'{value}' must be a positive whole number"


def number_in_evidence(number, evidence):
    """The number the AI gave must actually appear in the quoted text."""
    found = [float(n.replace(",", "")) for n in re.findall(r"\d[\d,]*\.?\d*", evidence or "")]
    return float(number) in found


WEIGHT_TO_KG = {"kg": 1, "g": 0.001, "tonne": 1000, "lb": 0.4536}
LENGTH_TO_CM = {"cm": 1, "mm": 0.1, "m": 100, "in": 2.54, "ft": 30.48}


def v_weight(value, evidence):
    if not isinstance(value, dict):
        return None, "must be {amount, unit}"
    amount, unit = value.get("amount"), str(value.get("unit", "")).lower()
    if not isinstance(amount, (int, float)) or amount <= 0:
        return None, f"amount '{amount}' must be a positive number"
    if unit not in WEIGHT_TO_KG:
        return None, f"unknown weight unit '{unit}'"
    if not number_in_evidence(amount, evidence):
        return None, f"amount {amount} does not appear in the evidence"
    return {"kg": round(amount * WEIGHT_TO_KG[unit], 2), "as_written": f"{amount} {unit}"}, None


def v_dimensions(value, evidence):
    if not isinstance(value, dict):
        return None, "must be {length, width, height, unit}"
    unit = str(value.get("unit", "")).lower()
    if unit not in LENGTH_TO_CM:
        return None, f"unknown length unit '{unit}'"
    result = {}
    for side in ("length", "width", "height"):
        n = value.get(side)
        if not isinstance(n, (int, float)) or n <= 0:
            return None, f"{side} '{n}' must be a positive number"
        if not number_in_evidence(n, evidence):
            return None, f"{side} {n} does not appear in the evidence"
        result[f"{side}_cm"] = round(n * LENGTH_TO_CM[unit], 1)
    return result, None


def v_bool(value, evidence):
    if isinstance(value, bool):
        return value, None
    return None, f"'{value}' must be true or false"


def v_date(value, evidence):
    try:
        d = datetime.strptime(str(value), "%Y-%m-%d").date()
    except ValueError:
        return None, f"'{value}' is not a YYYY-MM-DD date"
    if d < date.today():
        return None, f"{value} is in the past"
    return value, None


VALIDATORS = {
    "customer_name": v_text, "company": v_text, "phone": v_phone, "email": v_email,
    "origin_city": v_text, "origin_pin": v_pin,
    "destination_city": v_text, "destination_pin": v_pin,
    "commodity": v_text, "package_count": v_positive_int, "package_type": v_text,
    "weight": v_weight, "dimensions": v_dimensions, "hazardous": v_bool,
    "pickup_date": v_date, "vehicle_type": v_text, "insurance_required": v_bool,
}


# ---------------- Step 5: Put it all together ----------------

def extract(email_text, source="pasted text"):
    record = {
        "status": None,
        "source": source,
        "extracted_at": datetime.now().isoformat(timespec="seconds"),
        "model": GROQ_MODEL,
        "data": {name: None for name in FIELDS},
        "trace": {},
        "issues": [],
        "missing_fields": [],
        "follow_up_questions": [],
    }

    problem = gate(email_text)
    if problem:
        record["status"] = "REJECTED"
        record["issues"].append(problem)
        return record

    ai = ask_ai(email_text)
    if not ai.get("is_freight_inquiry"):
        record["status"] = "REJECTED"
        record["issues"].append("This text is not a freight / shipping inquiry.")
        return record

    ai_fields = ai.get("fields", {})
    dropped = []  # fields the AI found but the code rejected -> ask the customer again
    for name in FIELDS:
        item = ai_fields.get(name) or {}
        value, evidence = item.get("value"), item.get("evidence")
        if value is None:
            continue  # not stated in the email

        if not evidence_found(evidence, email_text):
            record["issues"].append(f"{name}: AI said '{value}' but its evidence "
                                    f"'{evidence}' is not in the email - value dropped.")
            dropped.append(name)
            continue

        clean, problem = VALIDATORS[name](value, evidence)
        if problem:
            record["issues"].append(f"{name}: {problem} - value dropped.")
            dropped.append(name)
            continue

        record["data"][name] = clean
        record["trace"][name] = {"evidence": evidence, "verified_in_source": True}

    data = record["data"]
    missing = [n for n in MANDATORY if data[n] is None]
    if data["phone"] is None and data["email"] is None:
        missing.append("phone or email")
    record["missing_fields"] = missing
    if "phone or email" in missing:  # already asking for contact details
        dropped = [n for n in dropped if n not in ("phone", "email")]
    to_ask = missing + [n for n in dropped if n not in missing]
    record["follow_up_questions"] = [
        FIELDS.get(n, "What is your phone number or email?") for n in to_ask]
    record["status"] = "NEEDS_INFO" if missing else "COMPLETE"
    return record


# ---------------- CLI output ----------------

def show_value(value):
    if value is None:
        return "-"
    if isinstance(value, dict):
        return ", ".join(f"{k}={v}" for k, v in value.items())
    return str(value)


def print_report(record):
    icon = {"COMPLETE": "✅", "NEEDS_INFO": "⚠️ ", "REJECTED": "❌"}[record["status"]]
    print("=" * 70)
    print(f" {icon} STATUS: {record['status']}    (source: {record['source']})")
    print("=" * 70)
    if record["status"] != "REJECTED":
        print(f" {'Field':<20}{'Value':<28}Evidence (quote from email)")
        print(" " + "-" * 68)
        for name in FIELDS:
            value = show_value(record["data"][name])
            evidence = record["trace"].get(name, {}).get("evidence") or ""
            mark = " *" if name in MANDATORY else ""
            print(f" {name + mark:<20}{value[:27]:<28}{evidence[:40]}")
        print("   (* = mandatory)")
    if record["issues"]:
        print("\n Issues:")
        for issue in record["issues"]:
            print(f"   - {issue}")
    if record["follow_up_questions"]:
        print("\n Questions to ask the customer:")
        for q in record["follow_up_questions"]:
            print(f"   ? {q}")
    print()


def main():
    args = sys.argv[1:]
    if not GROQ_API_KEY:
        sys.exit("GROQ_API_KEY is not set. Put GROQ_API_KEY=your-key in a .env file in this folder.")

    if args:
        path = Path(args[0])
        email_text, source = path.read_text(), path.name
    else:
        print("Paste the email below, then press Ctrl+D (Linux/Mac) or Ctrl+Z Enter (Windows):\n")
        email_text, source = sys.stdin.read(), "pasted text"

    try:
        record = extract(email_text, source)
    except (urllib.error.URLError, TimeoutError, KeyError, ValueError) as error:
        sys.exit(f"AI call failed: {error}")

    print_report(record)

    RESULTS_DIR.mkdir(exist_ok=True)
    out = RESULTS_DIR / (Path(source).stem.replace(" ", "_") + ".json")
    out.write_text(json.dumps(record, indent=2, ensure_ascii=False))
    print(f" Full JSON saved to: {out.relative_to(HERE)}")


if __name__ == "__main__":
    main()
