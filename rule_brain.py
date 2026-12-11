"""The agent's brain: understanding + deterministic decisions.

  1. UNDERSTAND  intent (clinic / florist / ...) and details from the user's message
                 -> an LLM (nlu.py) when one is available, otherwise offline keyword rules
  2. DECIDE      deterministic: what's missing? ask. All there? summarise and ask for yes.
  3. EXECUTE     tools (tools.py) fetch real data and make the booking
"""
import json
import os
import re
from datetime import date, datetime, timedelta

from db import BUSINESS_INFO, CLINIC_SLOTS, DELIVERY_SLOTS, FLOWERS
from tools import run_tool

# ------------------------------------------------------------------ vocab
CLINIC_WORDS = ["clinic", "doctor", "dr", "appointment", "checkup", "check-up", "consult",
                "patient", "fever", "cough", "cold", "pain", "tooth", "teeth", "dentist",
                "dental", "skin", "rash", "acne", "derma", "child", "kid", "baby", "son",
                "daughter", "sick", "headache", "physician", "pediatric", "allergy"]
FLORIST_WORDS = ["flower", "flowers", "florist", "bouquet", "rose", "roses", "tulip", "tulips",
                 "lily", "lilies", "orchid", "orchids", "sunflower", "sunflowers", "carnation",
                 "carnations", "deliver", "delivery", "gift", "anniversary", "birthday",
                 "valentine", "stems"]
SPECIALTY_WORDS = {
    "Dentist": ["tooth", "teeth", "toothache", "dentist", "dental", "gum", "cavity"],
    "Dermatologist": ["skin", "rash", "acne", "derma", "itch", "pimple", "hair fall"],
    "Pediatrician": ["child", "kid", "baby", "son", "daughter", "pediatric", "infant"],
    "General Physician": ["fever", "cough", "cold", "headache", "checkup", "check-up", "general",
                          "physician", "flu", "sick", "body pain", "stomach", "allergy"],
}
UNWELL_WORDS = ["terrible", "awful", "unwell", "not well", "not feeling well",
                "feel sick", "feeling sick", "ill", "dizzy", "nausea", "nauseous", "vomit", "vomiting",
                "weak", "weakness", "tired", "fatigue", "body ache", "pain", "hurts", "hurting", "sore"]
SPECIALTY_WORDS["General Physician"] += UNWELL_WORDS
CLINIC_WORDS += [w for ws in SPECIALTY_WORDS.values() for w in ws]
# Feelings, not symptoms: ask what would help (flowers or a doctor) instead of assuming.
MOOD_WORDS = ["sad", "unhappy", "feeling low", "feel low", "feeling down", "feel down", "depressed", "lonely",
              "stressed", "stress", "anxious", "anxiety", "upset", "heartbroken", "broken heart", "bored",
              "crying", "blue", "gloomy", "miserable", "hopeless", "not happy", "feel bad", "feeling bad",
              "bad day", "rough day", "low mood", "need cheering", "cheer me up", "cheer up"]
MOOD_REPLY = ("I'm sorry you're feeling this way. Would some flowers help? I can send a cheerful bouquet, "
              "to you or to someone you love, with a happy note on the card. Or, if it's been weighing on you "
              "for a while, I can book a visit with our General Physician to talk it through. "
              "Which would you like: flowers or a doctor?")
MOOD_FLOWER_TIP = "Sunflowers and yellow tulips are lovely mood-lifters. "
CHEER_CARD = "Sending you a little sunshine. Brighter days are coming, and you are loved!"
# Self-harm: never book, point to help right away (deterministic, checked before the LLM).
CRISIS_WORDS = ["suicide", "suicidal", "kill myself", "end my life", "want to die", "self harm", "self-harm",
                "hurt myself", "no reason to live"]
CRISIS_REPLY = ("I'm really sorry you're feeling this way, and I'm glad you told me. Please talk to someone "
                "right now: Tele-MANAS (free, 24x7, India) on 14416, or call 112 if you're in danger. "
                "You don't have to go through this alone.")
EMERGENCY_WORDS = ["chest pain", "can't breathe", "cant breathe", "cannot breathe", "difficulty breathing",
                   "not breathing", "unconscious", "fainted", "heavy bleeding", "bleeding a lot", "stroke",
                   "heart attack", "seizure", "overdose", "poisoned", "suicide", "kill myself", "end my life"]
EMERGENCY_REPLY = ("This sounds like it could be a medical emergency. Please call 112 (ambulance: 108) "
                   "or go to the nearest emergency room right now. I can only book regular appointments, "
                   "and this shouldn't wait.")
GREETING_REPLY = ("Hi! I can book a doctor's appointment at CityCare Clinic or a flower delivery "
                  "from Petal & Stem Florist. What do you need?")
IDENTITY_REPLY = ("I'm the booking assistant for CityCare Clinic and Petal & Stem Florist. I can book "
                  "doctor appointments, arrange flower deliveries, and look up existing bookings.")
OFF_TOPIC_REPLY = ("Sorry, I can only help with CityCare Clinic appointments and Petal & Stem "
                   "flower orders.")
ASK_WHICH_REPLY = ("Happy to help! Is this a doctor's appointment at CityCare Clinic, "
                   "or a flower order from Petal & Stem Florist?")
EMPATHY = "I'm sorry you're not feeling well. "
SYMPTOMS = ["toothache", "tooth", "teeth", "gum", "cavity", "rash", "acne", "itch", "pimple",
            "hair fall", "skin", "fever", "cough", "cold", "headache", "flu", "stomach",
            "allergy", "body pain", "checkup", "check-up"]
YES = {"yes", "y", "yeah", "yep", "yup", "confirm", "confirmed", "ok", "okay", "sure",
       "correct", "go ahead", "book it", "sounds good", "perfect", "done", "please do"}
NO = {"no", "n", "nope", "wrong", "change", "not correct", "wait"}
NUM_WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
             "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "fifteen": 15,
             "twenty": 20, "fifty": 50, "dozen": 12, "a dozen": 12, "hundred": 100}
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
FLOWER_RE = re.compile(
    r"(?:(\d+|a dozen|dozen|" + "|".join(k for k in NUM_WORDS if k not in ("dozen", "a dozen")) +
    r")\s+)?(?:(red|white|yellow|purple|pink)\s+)?(rose|tulip|lil(?:y|ies)|orchid|sunflower|carnation)s?\b")


def _has_word(text: str, words) -> bool:
    return any(re.search(rf"\b{re.escape(w)}\b", text) for w in words)


# ------------------------------------------------------------------ extractors
def parse_date(t: str):
    today = date.today()
    if "day after tomorrow" in t:
        return today + timedelta(days=2)
    if re.search(r"\btomorrow\b|\btmrw\b|\btmr\b", t):
        return today + timedelta(days=1)
    if re.search(r"\btoday\b|\btonight\b", t):
        return today
    m = re.search(r"\b(\d{4})-(\d{2})-(\d{2})\b", t)
    if m:
        try:
            return date(int(m[1]), int(m[2]), int(m[3]))
        except ValueError:
            return None
    for i, day in enumerate(WEEKDAYS):
        if re.search(rf"\b({day}|{day[:3]})\b", t):
            ahead = (i - today.weekday()) % 7 or 7
            return today + timedelta(days=ahead)
    mon = "|".join(MONTHS)
    m = (re.search(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({mon})[a-z]*\b", t) or
         re.search(rf"\b({mon})[a-z]*\s+(\d{{1,2}})(?:st|nd|rd|th)?\b", t))
    if m:
        a, b = m.groups()
        d, mo = (int(a), b) if a.isdigit() else (int(b), a)
        return _future(d, MONTHS.index(mo[:3]) + 1)
    m = re.search(r"\b(\d{1,2})/(\d{1,2})\b", t)  # dd/mm
    if m:
        return _future(int(m[1]), int(m[2]))
    return None


def _future(d: int, mo: int):
    today = date.today()
    try:
        x = date(today.year, mo, d)
        return x if x >= today else date(today.year + 1, mo, d)
    except ValueError:
        return None


def parse_time(t: str):
    """Returns 'HH:MM', or a part-of-day word ('morning', 'afternoon', 'evening', 'night')."""
    m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", t)
    if m:
        h, mi = int(m[1]), int(m[2] or 0)
        if m[3] == "pm" and h != 12:
            h += 12
        if m[3] == "am" and h == 12:
            h = 0
        return f"{h:02d}:{mi:02d}"
    m = re.search(r"\b(\d{1,2}):(\d{2})\b", t)
    if m:
        h = int(m[1])
        if 1 <= h <= 7:  # "3:30" in a clinic context means afternoon
            h += 12
        return f"{h:02d}:{m[2]}"
    m = re.search(r"\b(?:at|around|about|by|after|before|near)\s+(\d{1,2})(?:\s*(?:ish|o'?clock))?\b", t)
    if m and 1 <= int(m[1]) <= 12:  # "around 11", "at 4" (1-8 are taken as pm)
        h = int(m[1])
        return f"{h + 12 if h < 9 else h:02d}:00"
    for word in ("morning", "afternoon", "evening", "night"):
        if word in t:
            return word
    if "noon" in t:
        return "afternoon"
    return None


ORDINALS = [(r"\b(first|1st|earliest|option 1|number 1)\b", 0), (r"\b(second|2nd|option 2|number 2)\b", 1),
            (r"\b(third|3rd|option 3|number 3)\b", 2), (r"\b(fourth|4th|option 4|number 4)\b", 3),
            (r"\b(last|latest|later|latter)\b", -1)]


def pick_option(t: str, options: list):
    """'the first one', 'earliest', 'last', or a yes when only one option was offered."""
    for pattern, idx in ORDINALS:
        if re.search(pattern, t) and options and idx < len(options):
            return options[idx]
    if len(options) == 1 and set(re.findall(r"[a-z']+", t)) & YES:
        return options[0]
    return None


def parse_window(t: str):
    """'9-12', '9 to 12', '3-6 pm', '6 to 9' -> start hour (24h) of the window."""
    m = re.search(r"\b(\d{1,2})(?::00)?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::00)?\s*(am|pm)?\b", t)
    if not m:
        return None
    h = int(m[1])
    if m[2] == "pm" or (m[2] is None and h < 9):
        h = h + 12 if h < 12 else h
    return h


def bare_hour(t: str):
    """A lone number like '10' or 'at 4' -> 24h hour (1-8 are taken as pm)."""
    m = re.fullmatch(r"\D*?(?:at\s+)?(\d{1,2})\s*(?:o'?clock)?\D*", t)
    if not m or not 1 <= int(m[1]) <= 12:
        return None
    h = int(m[1])
    return h + 12 if h < 9 else h


def parse_phone(t: str):
    m = re.search(r"(\+?\d[\d\s-]{8,}\d)", t)
    if m and len(re.sub(r"\D", "", m[1])) >= 10:
        return m[1].strip()
    return None


def parse_name(raw: str):
    m = re.search(r"(?:my name is|name is|name\s*:)\s+([A-Za-z][A-Za-z .']{0,40}?)"
                  r"(?=\s*(?:,|\.|!|$|\band\b|\bmy\b|\bphone\b|\bnumber\b|\+?\d))", raw, re.I)
    return m[1].strip().title() if m else None


def parse_flowers(t: str, catalog: list):
    """Returns list of (flower_row, qty or None)."""
    found = []
    for qty, color, name in FLOWER_RE.findall(t):
        name = "lily" if name.startswith("lil") else name
        rows = [f for f in catalog if f["name"].lower() == name]
        if color:
            rows = [f for f in rows if f["color"].lower() == color] or rows
        if not rows:
            continue
        q = int(qty) if qty.isdigit() else NUM_WORDS.get(qty)
        found.append((rows[0], q))
    return found


# ------------------------------------------------------------------ the brain
# Offline answers to common questions, from the same business facts the LLM uses.
FAQ = [  # (pattern, fact key, how to phrase it)
    (r"\b(where|address|location|located|directions?|reach|how (do|can) i get)\b", "address", "{name} is at {v}."),
    (r"\b(timings?|hours|open|close[sd]?|opening|closing)\b", "hours", "{name}: {v}"),
    (r"\b(fees?|charges?|consultation cost|how much (is|does) (the )?(consultation|visit|appointment))\b",
     "consultation_fee", "Consultation fee at {name}: {v}."),
    (r"\b(phone|contact|call you|number for)\b", "phone", "You can call {name} on {v}."),
    (r"\bpark", "parking", "{v}."),
    (r"\b(pay|payment|upi|card payment|cash)\b", "payment", "{name} accepts: {v}."),
    (r"\b(deliver(y)? (fee|charge|cost)|delivery free)\b", "delivery_fee", "Delivery: {v}."),
    (r"\b(deliver to|delivery area|which areas|outside)\b", "delivery_area", "We deliver: {v}."),
    (r"\b(cancel|cancellation)\b", "cancellation", "{v}."),
    (r"\bwalk[- ]?ins?\b", "walk_ins", "{v}."),
]
QUESTION_RE = re.compile(r"\?|^(where|what|when|how|which|who|is|are|do|does|can|could|tell me)\b")


def faq_answer(t: str, domain):
    """Answer a factual question from BUSINESS_INFO, or None."""
    if not QUESTION_RE.search(t):
        return None
    if "florist" in t or "flower" in t or "shop" in t or "deliver" in t:
        domain = "florist"
    elif "clinic" in t or "doctor" in t or "hospital" in t:
        domain = "clinic"
    if re.search(r"\b(price|cost|how much|rate)\b", t):  # flower prices from the catalog
        hits = [f for f in FLOWERS if re.search(r"(?<![a-z])" + f[1].lower().rstrip("y") + r"(y|ies|s|es)?(?![a-z])", t)]
        if hits:
            return "Prices at Petal & Stem: " + ", ".join(f"{f[2]} {f[1]} Rs {f[3]:.0f}/stem" for f in hits) + "."
    for pattern, key, phrase in FAQ:
        if re.search(pattern, t):
            for biz in ([domain] if domain else []) + ["clinic", "florist"]:
                info = BUSINESS_INFO[biz]
                if key in info:
                    return phrase.format(name=info["name"], v=info[key])
    return None


class RuleBrain:
    def __init__(self, nlu=None) -> None:
        self.nlu = nlu              # LLM understanding (nlu.LLMUnderstanding) or None for offline rules
        self.on_tool = None
        self.last_understanding = {"source": None, "intent": None}
        self.location = None        # {"lat", "lon", "label"}: when set, real nearby places are offered
        self.location_error = None
        self._places: list = []     # real places we just listed
        self.reset()
        if os.getenv("LOCATION"):
            self.set_location(os.getenv("LOCATION"))

    # ---------------------------------------------------------- real nearby places
    def set_location(self, text: str):
        """'Vijay Nagar, Indore' or '22.69,75.85'. Returns the area label, or None (see location_error)."""
        import places
        try:
            self.location, self.location_error = places.locate(text), None
            self.s.pop("place_done", None)
            return self.location["label"]
        except places.PlaceError as e:
            self.location_error = str(e)
            return None

    def _offer_places(self, kind: str):
        """List real places near the user; returns the question, or None to continue with the demo business."""
        import places
        what = "florists" if kind == "florist" else f"{kind.lower()}s / clinics"
        data, err = self.tool("find_nearby_places", kind=kind, lat=self.location["lat"], lon=self.location["lon"])
        found = [] if err else data["places"]
        if not found:
            self.s["place_done"] = True
            self.place_note = f"(I couldn't find {what} near {self.location['label']} on OpenStreetMap, so I'll use our demo business.) "
            return None
        self._places = found
        lines = []
        for i, p in enumerate(found, 1):
            extra = " - ".join(x for x in (p["phone"] and f"tel {p['phone']}", p["hours"]) if x)
            lines.append(f"  {i}. {p['name']} - {p['address']} ({p['km']} km)" + (f" - {extra}" if extra else ""))
        demo = "Petal & Stem, our demo florist" if kind == "florist" else "CityCare, our demo clinic"
        return self._ask("place", f"Real {what} near {self.location['label']} (from OpenStreetMap):\n"
                                  + "\n".join(lines) + f"\nWhich one? (or say 'demo' for {demo}). "
                                  "This is a demo: nothing is sent to them.",
                         options=[p["name"] for p in found])

    def _pick_place(self, t: str):
        """Handle the answer to the 'which real place?' question. Returns a reply, or None if not an answer."""
        if re.search(r"\b(demo|citycare|petal|skip|none|any|doesn'?t matter|whatever)\b", t):
            self.s["place_done"] = True
            return "Okay, our demo business then. " + self._next_step()
        names = [p["name"] for p in self._places]
        pick = pick_option(t, names)
        m = re.fullmatch(r"\D*?(\d)\D*", t)
        if not pick and m and 1 <= int(m[1]) <= len(names):
            pick = names[int(m[1]) - 1]
        if not pick:
            words = set(re.findall(r"[a-z]{3,}", t)) - {"the", "one", "clinic", "dental", "care", "shop", "florist",
                                                         "doctor", "hospital", "centre", "center", "please"}
            pick = next((n for n in names if words & set(re.findall(r"[a-z]{3,}", n.lower()))), None)
        if not pick:
            return None
        p = next(x for x in self._places if x["name"] == pick)
        self.s.update(place=p, place_done=True)
        if self.domain == "clinic":
            spec = self.s["doctor"]["specialty"] if "doctor" in self.s else "General Physician"
            self.s["doctor"], _ = self.tool("register_place", place_name=p["name"], specialty=spec,
                                            address=p["address"], phone=p["phone"], hours=p["hours"])
        return f"Great, {p['name']}. " + self._next_step()

    def reset(self) -> None:
        self.domain = None          # "clinic" | "florist"
        self.s: dict = {}           # collected slots
        self.asked = None           # slot(s) we just asked for
        self.confirming = False
        self.options: list = []     # choices we just listed (times / delivery windows)
        self.last_question = None
        self._turn_start = "{}"
        self.mood = False           # user is feeling low: suggest cheerful flowers and a card message
        self.card_suggestion = None

    # -- tool helper: every data lookup / action goes through tools.py
    def tool(self, name: str, **args):
        result, is_error = run_tool(name, args)
        if self.on_tool:
            self.on_tool(name, args, result, is_error)
        return json.loads(result), is_error

    # -- entry point
    def chat(self, user_text: str, on_tool=None) -> str:
        self.on_tool = on_tool
        raw = user_text.strip()
        t = raw.lower()
        self._turn_start = json.dumps(self.s, sort_keys=True, default=str)  # to tell if this turn taught us anything

        if _has_word(t, ["start over", "reset"]):
            self.reset()
            return "No problem, I've cleared that. Do you need a clinic appointment or a flower order?"

        if re.search(r"\b(my|all|show|list|see|view)\b.*\b(bookings?|appointments|orders)\b|what (did|have) i (book|order)", t) \
                and not re.search(r"#?\s*\d+\b", t):
            self.last_understanding = {"source": "rules", "intent": "list bookings"}
            return self._list_bookings()

        if _has_word(t, CRISIS_WORDS):
            self.reset()
            self.last_understanding = {"source": "rules", "intent": "crisis"}
            return CRISIS_REPLY
        if self.asked == "mood":
            self._answer_mood(t)  # sets the business, then normal handling continues
        if self.asked == "card" and self.card_suggestion and re.fullmatch(
                r"(yes|yeah|yep|ok|okay|sure|use (it|that|this)|that'?s? (nice|good|lovely|perfect)|"
                r"sounds good|love it|perfect|lovely|nice|please|yes please)[ .!]*", t):
            self.s["card"] = self.card_suggestion
            return self._next_step()
        if self.asked == "place" and self._places:  # "the second one", "Star dental", "demo"
            picked = self._pick_place(t)
            if picked:
                self.last_understanding = {"source": "rules", "intent": "picked a place"}
                return self._pop_place_note() + picked

        understood = self.nlu.understand(raw, self._context()) if self.nlu else None
        self.last_understanding = {"source": "llm" if understood else "rules",
                                   "intent": understood and understood["intent"]}
        had_domain = self.domain
        note = self._maybe_location(raw, t, understood and understood["entities"].get("location"))
        if note and had_domain and not self.confirming:  # "I'm in X" mid-booking: re-plan with real places
            return note + self._pop_place_note() + self._next_step()
        reply = self._chat_llm(raw, t, understood) if understood else self._chat_rules(raw, t)
        if note and not self.domain:
            reply = "I'll show real clinics and florists near you. Do you need a doctor's appointment or flowers?"
        return note + self._pop_place_note() + reply

    def _list_bookings(self) -> str:
        data, err = self.tool("list_bookings")
        if err or not (data["appointments"] or data["orders"]):
            return "You haven't booked anything yet."
        lines = []
        for a in data["appointments"]:
            when = date.fromisoformat(a["date"]).strftime("%a %d %b")
            real = " (real place, demo booking)" if a["source"] == "real" else ""
            lines.append(f"  - Appointment #{a['id']}: {a['patient_name']} with {a['doctor']}{real}, "
                         f"{when} at {a['time']} - {a['reason']}")
        for o in data["orders"]:
            when = date.fromisoformat(o["delivery_date"]).strftime("%a %d %b")
            items = ", ".join(f"{i['quantity']} {i['flower']}" for i in o["items"])
            shop = f" from {o['shop']} (real shop, demo order)" if o.get("shop") else ""
            lines.append(f"  - Order #{o['id']}: {items}{shop}, Rs {o['total']:.0f}, {when} {o['delivery_slot']}")
        tail = f"\n\nBack to your booking: {self.last_question}" if self.domain and self.last_question else ""
        return "Here's everything booked so far:\n" + "\n".join(lines) + tail

    def _answer_mood(self, t: str) -> None:
        """After 'flowers or a doctor?': pick the business; the rest of the message is handled normally."""
        flowers = (_has_word(t, FLORIST_WORDS + ["bouquet", "cheer", "happy"])
                   or pick_option(t, ["flowers", "doctor"]) == "flowers")
        doctor = (_has_word(t, ["doctor", "dr", "physician", "clinic", "appointment", "talk", "consult"])
                  or pick_option(t, ["flowers", "doctor"]) == "doctor")
        if flowers == doctor:  # neither or both: let normal understanding decide
            return
        self.asked, self.options = None, []
        if flowers:
            self.domain, self.mood = "florist", True
        else:
            self.domain = "clinic"
            gp = next(d for d in self.tool("list_doctors")[0]["doctors"] if d["specialty"] == "General Physician")
            self.s.setdefault("doctor", gp)
            self.s.setdefault("reason", "feeling low")

    def _mood_question(self) -> str:
        self.mood = True
        return self._ask("mood", MOOD_REPLY, options=["flowers", "doctor"])

    def _pop_place_note(self) -> str:
        note, self.place_note = getattr(self, "place_note", ""), ""
        return note

    LOCATION_RE = re.compile(r"\b(?:i(?:'m| am) (?:in|at|near|around)|i live (?:in|at|near)|i stay (?:in|at|near)|"
                             r"my location is|my area is|located (?:in|at|near)|search near|find (?:one |something )?near)"
                             r"\s+([a-z0-9][a-z0-9 ,.'-]{2,60})")

    def _maybe_location(self, raw: str, t: str, llm_location=None):
        """'I'm in Vijay Nagar, Indore' -> set the location. Returns a note to prefix, or ''."""
        if self.asked == "address":  # a delivery address is not the user's location
            return ""
        m = self.LOCATION_RE.search(t)
        if m and re.match(r"(pain|a |an |the |trouble|need|bed|love|hurry|agony|bad|so |really|my |hospital)",
                          m[1]):  # "I'm in pain" is not a place
            m = None
        where = llm_location or (raw[m.start(1):m.end(1)].strip(" .") if m else None)
        if not where:
            return ""
        label = self.set_location(where)
        return f"Got it, you're near {label}. " if label else f"(I couldn't find '{where}' on the map.) "

    def _context(self) -> dict:
        """What the LLM needs to interpret a short answer like 'the first one' or 'Ravi'."""
        collected = {k: v for k, v in self.s.items() if k not in ("doctor", "items", "place", "place_done")}
        if self.s.get("place"):
            collected["chosen real place"] = {k: self.s["place"][k] for k in ("name", "address", "phone", "hours")}
        if "doctor" in self.s:
            collected["doctor"] = self.s["doctor"]["name"]
        if self.s.get("items"):
            collected["flowers"] = [f"{it['qty'] or '?'} {it['flower']['color']} {it['flower']['name']}"
                                    for it in self.s["items"].values()]
        return {"domain": self.domain, "last_question": self.last_question,
                "options": self.options, "collected": collected,
                "location": self.location and self.location["label"]}

    # ---------------------------------------------------------- LLM-understood path
    def _chat_llm(self, raw: str, t: str, u: dict) -> str:
        intent, e = u["intent"], u["entities"]
        if intent == "emergency":
            self.reset()
            return EMERGENCY_REPLY
        if intent == "lookup" and e.get("booking_id"):
            return self._lookup(e.get("booking_kind") or "appointment", int(e["booking_id"]))
        if intent == "question":
            ans = (u.get("answer") or "").strip() or faq_answer(t, self.domain) or (
                "Sorry, I don't have that information. You can call the clinic on "
                f"{BUSINESS_INFO['clinic']['phone']} or the florist on {BUSINESS_INFO['florist']['phone']}.")
            return self._resume(ans)
        words = set(re.findall(r"[a-z']+", t))
        if (not self.confirming and len(self.options) > 1 and words and not re.search(r"\d", t)
                and words <= YES | {"please", "fine", "sure", "that"}):
            e = {**e, "date": None, "time": None, "delivery_window": None}  # bare "yes" can't pick one of several
        if self.confirming:
            if u["confirmation"] == "yes":
                return self._book()
            self.confirming = False
            if not self._apply(e):
                return "Sure, what would you like to change?"
            return self._next_step()
        newly_clinic = False
        if intent in ("clinic", "florist"):
            if self.domain and intent != self.domain:  # user switched business: start fresh
                self.reset()
            newly_clinic = intent == "clinic" and self.domain is None
            self.domain = intent
        if intent == "feeling_low":
            if not self.domain:
                return self._mood_question()
            self.mood = True
            return f"I'm sorry you're feeling low. Back to your booking: {self.last_question or ''}".strip()
        if not self.domain:
            return {"greeting": GREETING_REPLY, "small_talk": IDENTITY_REPLY,
                    "off_topic": OFF_TOPIC_REPLY + " Would you like to book an appointment or order flowers?",
                    }.get(intent, ASK_WHICH_REPLY)
        if intent in ("off_topic", "small_talk"):  # mid-booking detour: answer, then steer back
            lead = OFF_TOPIC_REPLY if intent == "off_topic" else IDENTITY_REPLY
            return f"{lead} Back to your booking: {self.last_question or ''}".strip()
        self._apply(e)
        self._free_text(raw, t)
        reply = self._next_step()
        unwell = self.s.get("reason") and "check" not in str(self.s.get("reason")).lower()
        return EMPATHY + reply if newly_clinic and unwell else reply

    def _resume(self, answer: str) -> str:
        """Answer a side question, then steer back to the booking in progress."""
        if self.confirming:  # mid-confirmation: show the summary again
            return f"{answer}" + chr(10) * 2 + self._next_step()
        if self.domain and self.last_question:
            return f"{answer}\n\nBack to your booking: {self.last_question}"
        return f"{answer} Would you like to book an appointment or order flowers?"

    def _apply(self, e: dict) -> bool:
        """Copy LLM-extracted details into the booking slots. Returns True if anything changed."""
        before = json.dumps(self.s, sort_keys=True, default=str)
        s = self.s
        if e.get("date"):
            try:
                s["date"] = date.fromisoformat(e["date"]).isoformat()
            except ValueError:
                pass
        if e.get("time"):
            s["time"] = e["time"].strip().lower()
        if e.get("name"):
            s["name"] = e["name"].strip().title()
        if e.get("phone") and len(re.sub(r"\D", "", e["phone"])) >= 10:
            s["phone"] = e["phone"].strip()
        if self.domain == "clinic":
            if (e.get("doctor_name") or e.get("specialty")) and not s.get("place"):  # keep a chosen real clinic
                doctors = self.tool("list_doctors")[0]["doctors"]
                wanted = (e.get("doctor_name") or "").lower()
                doc = next((d for d in doctors if wanted and any(
                    part.lower() in wanted for part in d["name"].replace("Dr.", "").split())), None)
                doc = doc or next((d for d in doctors if d["specialty"] == e.get("specialty")), None)
                if doc:
                    s["doctor"] = doc
            if e.get("reason"):
                s["reason"] = e["reason"].strip()
        elif self.domain == "florist":
            if e.get("flowers"):
                catalog = self.tool("list_flowers")[0]["flowers"]
                items = s.setdefault("items", {})
                for f in e["flowers"]:
                    name = (f.get("name") or "").lower().replace("lilies", "lily")  # "Yellow Sunflowers" too
                    rows = [r for r in catalog if re.search(r"(?<![a-z])" + r["name"].lower() + r"(e?s)?(?![a-z])", name)]
                    color = (f.get("color") or next((r["color"] for r in rows if r["color"].lower() in name), "")).lower()
                    if color:
                        rows = [r for r in rows if r["color"].lower() == color] or rows
                    if not rows:
                        continue
                    row = rows[0]
                    for fid, it in list(items.items()):  # "white ones" replaces an unsized red rose
                        if it["flower"]["name"] == row["name"] and fid != row["id"] and it["qty"] is None:
                            del items[fid]
                    prev = items.get(row["id"], {}).get("qty")
                    items[row["id"]] = {"flower": row, "qty": f.get("quantity") or prev}
            if e.get("delivery_window") in DELIVERY_SLOTS:
                s["slot"] = e["delivery_window"]
            if e.get("address"):
                s["address"] = e["address"].strip()
            if e.get("no_card_message"):
                s["card"] = ""
            elif e.get("card_message"):
                s["card"] = e["card_message"].strip()
        return json.dumps(self.s, sort_keys=True, default=str) != before

    def _lookup(self, kind: str, booking_id: int) -> str:
        data, err = self.tool("get_booking", kind=kind, booking_id=booking_id)
        if err:
            return f"I couldn't find {kind} #{booking_id}."
        if kind == "order":
            items = ", ".join(f"{i['quantity']} {i['flower']}" for i in json.loads(data["items_json"]))
            return (f"Order #{data['id']} for {data['customer_name']}: {items}, Rs {data['total']:.0f}, "
                    f"delivery {data['delivery_date']} ({data['delivery_slot']}) to {data['address']}.")
        doc = next(d for d in self.tool("list_doctors")[0]["doctors"] if d["id"] == data["doctor_id"])
        return (f"Appointment #{data['id']} for {data['patient_name']} with {doc['name']} "
                f"on {data['date']} at {data['time']} ({data['reason']}).")

    # ---------------------------------------------------------- offline rules path
    def _chat_rules(self, raw: str, t: str) -> str:
        if _has_word(t, EMERGENCY_WORDS):
            self.reset()
            return EMERGENCY_REPLY
        if re.search(r"\bwho are you\b|\bwhat are you\b|\bwhat can you do\b", t):
            return IDENTITY_REPLY

        ans = faq_answer(t, self.domain)  # "where is the clinic?", "what are your timings?"
        if ans:
            return self._resume(ans)

        # booking lookup: "check order 3", "status of appointment #2"
        m = re.search(r"\b(appointment|order|booking)\b\D{0,15}#?\s*(\d+)\b", t)
        if m and _has_word(t, ["check", "status", "show", "find", "look", "my", "details"]):
            return self._lookup("order" if m[1] == "order" else "appointment", int(m[2]))

        # confirmation step
        if self.confirming:
            words = set(re.findall(r"[a-z']+", t))
            if t in YES or (words & YES and not words & NO):
                return self._book()
            self.confirming = False
            changed = self._extract(raw, t)
            if not changed:
                return "Sure, what would you like to change?"

        # 1. intent detection
        clinic, florist = _has_word(t, CLINIC_WORDS), _has_word(t, FLORIST_WORDS)
        answering = self.asked in ("name_phone", "address", "card", "reason")
        newly_clinic = False
        if clinic != florist and not (self.domain and answering):
            new = "clinic" if clinic else "florist"
            if self.domain and new != self.domain:  # user switched business: start fresh
                self.reset()
            newly_clinic = new == "clinic" and self.domain is None
            self.domain = new
        if _has_word(t, MOOD_WORDS):
            self.mood = True
            if not self.domain:
                return self._mood_question()
        if not self.domain:
            if _has_word(t, ["hi", "hello", "hey", "help"]) and len(t.split()) <= 3:
                return GREETING_REPLY
            return ASK_WHICH_REPLY

        # 2. slot extraction, 3-5. ask / confirm
        if not self.confirming:
            self._extract(raw, t)
        reply = self._next_step()
        unwell = _has_word(t, UNWELL_WORDS + SYMPTOMS[:-2])
        return EMPATHY + reply if newly_clinic and unwell else reply

    # ---------------------------------------------------------- extraction
    def _extract(self, raw: str, t: str) -> bool:
        before = json.dumps(self.s, sort_keys=True, default=str)
        if self.asked in ("address", "card", "reason"):  # free-text answer: don't mine it for dates etc.
            self._free_text(raw, t)
            return json.dumps(self.s, sort_keys=True, default=str) != before
        d = parse_date(t)
        if d:
            self.s["date"] = d.isoformat()
        elif self.asked == "date":  # "the first one", "earliest", "yes" to a single offer
            picked = pick_option(t, self.options)
            if picked:
                self.s["date"] = picked
        phone = parse_phone(raw)
        if phone:
            self.s["phone"] = phone
        name = parse_name(raw)
        if name:
            self.s["name"] = name
        if self.domain == "clinic":
            self._extract_clinic(t)
        elif self.domain == "florist":
            self._extract_florist(raw, t)
        self._free_text(raw, t)
        return json.dumps(self.s, sort_keys=True, default=str) != before

    def _extract_clinic(self, t: str) -> None:
        doctors = (self.tool("list_doctors")[0]["doctors"]
                   if "doctor" not in self.s or (re.search(r"\bdr\b", t) and not self.s.get("place")) else None)
        if doctors:
            for doc in doctors:  # by name: "Dr. Mehta", "rao"
                last = doc["name"].split()[-1].lower()
                first = doc["name"].split()[1].lower()
                if re.search(rf"\b({last}|{first})\b", t):
                    self.s["doctor"] = doc
            if "doctor" not in self.s:
                for spec, words in SPECIALTY_WORDS.items():
                    if _has_word(t, words) or spec.lower() in t:
                        self.s["doctor"] = next(x for x in doctors if x["specialty"] == spec)
                        self.s.setdefault("reason", next(
                            (w for w in SYMPTOMS if _has_word(t, [w])),
                            "feeling unwell" if _has_word(t, UNWELL_WORDS) else "Consultation"))
                        break
        tm = parse_time(t)
        if not tm and self.asked == "time":
            h = bare_hour(t)
            tm = f"{h:02d}:00" if h is not None else pick_option(t, self.options)
        if tm:
            self.s["time"] = tm

    def _extract_florist(self, raw: str, t: str) -> None:
        catalog = self.tool("list_flowers")[0]["flowers"] if FLOWER_RE.search(t) else []
        items = self.s.setdefault("items", {})
        for flower, qty in parse_flowers(t, catalog):
            items[flower["id"]] = {"flower": flower, "qty": qty or items.get(flower["id"], {}).get("qty")}
        # "white ones, 10" answers "how many red roses?": switch colour, then take the number
        if self.asked == "qty":
            color = re.search(r"\b(red|white|yellow|purple|pink)\b", t)
            if color:
                catalog = self.tool("list_flowers")[0]["flowers"]
                for fid, it in list(items.items()):
                    if it["qty"] is None:
                        alt = next((f for f in catalog if f["name"] == it["flower"]["name"]
                                    and f["color"].lower() == color[1]), None)
                        if alt and alt["id"] != fid:
                            del items[fid]
                            items[alt["id"]] = {"flower": alt, "qty": None}
            m = re.search(r"\b(\d+)\b", t) or None
            q = int(m[1]) if m else next((v for k, v in NUM_WORDS.items() if _has_word(t, [k])), None)
            for it in items.values():
                if it["qty"] is None and q:
                    it["qty"] = q
        slot = next((s for s in DELIVERY_SLOTS if s in t), None)
        h = parse_window(t)
        if h is None and self.asked == "slot":
            h = bare_hour(t)
        if not slot and h is not None:
            slot = next((s for s in DELIVERY_SLOTS if int(s[:2]) <= h < int(s[6:8])), None)
        if not slot and self.asked == "slot":
            slot = pick_option(t, self.options)
        if not slot:
            tm = parse_time(t)
            slot = {"morning": DELIVERY_SLOTS[0], "afternoon": DELIVERY_SLOTS[1],
                    "evening": DELIVERY_SLOTS[2], "night": DELIVERY_SLOTS[3]}.get(tm)
            if tm and ":" in tm:
                h = int(tm[:2])
                slot = next((s for s in DELIVERY_SLOTS if int(s[:2]) <= h < int(s[6:8])), None)
        if slot:
            self.s["slot"] = slot
        m = re.search(r"(?:address is|address\s*:)\s+(.{5,})", raw, re.I)
        if m:
            self.s["address"] = m[1].strip()
        m = re.search(r"(?:card (?:says|should say|message is)|message\s*:)\s+(.+)", raw, re.I)
        if m:
            self.s["card"] = m[1].strip().strip('"')

    def _free_text(self, raw: str, t: str) -> None:
        """If we asked for a free-text detail, take the answer as that detail."""
        if self.asked == "name_phone" and "name" not in self.s:
            rest = re.sub(r"(\+?\d[\d\s-]{8,}\d)", " ", raw)
            rest = re.sub(r"(?i)\b(i am|i'm|it's|its|name|my|phone|number|is|and)\b|[,.:;!]", " ", rest)
            words = rest.split()
            if 1 <= len(words) <= 4 and all(w.isalpha() for w in words):
                self.s["name"] = " ".join(words).title()
        elif self.asked == "address" and "address" not in self.s and len(raw) >= 5:
            self.s["address"] = re.sub(r"(?i)^\s*(?:the\s+)?address\s*(?:is)?\s*:?\s*", "", raw) or raw
        elif self.asked == "card" and "card" not in self.s:
            self.s["card"] = "" if t in NO or t in {"none", "skip", "no message", "no thanks", "nothing"} else raw
        elif self.asked == "reason" and "reason" not in self.s:
            self.s["reason"] = raw

    # ---------------------------------------------------------- decide next step
    def _next_step(self) -> str:
        return self._clinic_step() if self.domain == "clinic" else self._florist_step()

    def _ask(self, slot: str, text: str, options=None) -> str:
        learned = json.dumps(self.s, sort_keys=True, default=str) != self._turn_start
        repeat = slot == self.asked and text == self.last_question and not learned
        self.asked, self.last_question = slot, text
        self.options = options or []
        if repeat:
            first = self.options[0] if self.options else ""
            if re.fullmatch(r"\d{4}-\d{2}-\d{2}", first):
                first = date.fromisoformat(first).strftime("%A")
            hint = " (for example 'the first one'" + (f" or '{first}')" if first else ")")
            return "Sorry, I didn't catch that. " + text + (hint if self.options else "")
        return text

    def _next_working_days(self, doc: dict, after: date, n: int = 3) -> list:
        """Next n dates (ISO) on or after `after` (never in the past) when the doctor works."""
        d, out = max(after, date.today()), []
        while len(out) < n:
            too_late = d == date.today() and datetime.now().strftime("%H:%M") >= CLINIC_SLOTS[-1]
            if d.strftime("%a") in doc["working_days"] and not too_late:
                out.append(d.isoformat())
            d += timedelta(days=1)
        return out

    @staticmethod
    def _fmt_days(isos: list) -> str:
        days = [date.fromisoformat(x).strftime("%a %d %b") for x in isos]
        return ", ".join(days[:-1]) + f" or {days[-1]}" if len(days) > 1 else days[0]

    def _clinic_step(self) -> str:
        s = self.s
        if "doctor" not in s:
            docs = self.tool("list_doctors")[0]["doctors"]
            lst = "\n".join(f"  - {d['name']} - {d['specialty']}" for d in docs)
            return self._ask("doctor", "Sure, a clinic appointment. What's the problem, or which doctor "
                                       f"would you like to see?\n{lst}")
        if self.location and not s.get("place_done"):
            q = self._offer_places(s["doctor"]["specialty"])
            if q:
                return q
        doc = s["doctor"]
        if "date" not in s:
            opts = self._next_working_days(doc, date.today())
            return self._ask("date", f"{doc['name']} ({doc['specialty']}) is next available on "
                                     f"{self._fmt_days(opts)}. Which day suits you?", options=opts)
        slots, err = self.tool("get_available_slots", doctor_id=doc["id"], date=s["date"])
        if err:
            s.pop("date")
            opts = self._next_working_days(doc, date.today())
            return self._ask("date", f"{slots['error']} {doc['name']} is next available on "
                                     f"{self._fmt_days(opts)}. Which one?", options=opts)
        free = slots["available_slots"]
        nice = date.fromisoformat(s["date"]).strftime("%A, %d %b")
        if not free:
            wanted = date.fromisoformat(s.pop("date"))
            opts = self._next_working_days(doc, wanted)
            why = ("is fully booked" if wanted.strftime("%a") in doc["working_days"]
                   else "doesn't work")
            return self._ask("date", f"{doc['name']} {why} on {nice}. The nearest available days are "
                                     f"{self._fmt_days(opts)}. Which one?", options=opts)
        tm = s.get("time")
        ranges = {"morning": ("00", "12"), "afternoon": ("12", "17"), "evening": ("16", "24"), "night": ("16", "24")}
        if tm in ranges:
            lo, hi = ranges[tm]
            pick = [x for x in free if lo <= x[:2] < hi]
            s["time"] = tm = pick[0] if pick else None
        if not tm or tm not in free:
            s.pop("time", None)
            tm = tm or s.get("time_pref")  # remember what they wanted while they choose an alternative
            if tm and re.fullmatch(r"\d{2}:\d{2}", tm):  # taken or off-hours: offer the closest free times
                s["time_pref"] = tm
                mins = lambda x: int(x[:2]) * 60 + int(x[3:])
                near = sorted(sorted(free, key=lambda x: abs(mins(x) - mins(tm)))[:2])
                return self._ask("time", f"{tm} isn't available with {doc['name']} on {nice}. The closest "
                                         f"free times are {' or '.join(near)}. Which one works?", options=near)
            return self._ask("time", f"Free times with {doc['name']} on {nice}: {self._fmt_times(free)}. "
                                     "Which time suits you?", options=free)
        if "name" not in s or "phone" not in s:
            need = " and ".join(x for x in ("name", "phone number") if x.split()[0] not in s)
            return self._ask("name_phone", f"Great, {tm} on {nice} is free. Could I have the patient's {need}?")
        if "reason" not in s:
            return self._ask("reason", "Briefly, what's the reason for the visit?")
        self.confirming, self.asked = True, None
        where = (f"\n  - Where: {s['place']['address']} (real place; demo booking, nothing is sent to them)"
                 if s.get("place") else "")
        return (f"Please confirm:\n  - Patient: {s['name']} ({s['phone']})\n  - Doctor: {doc['name']} "
                f"({doc['specialty']}){where}\n  - When: {nice} at {tm}\n  - Reason: {s['reason']}\nShall I book it? (yes/no)")

    @staticmethod
    def _fmt_times(free: list) -> str:
        """Long lists become ranges: '10:30-13:00 and 17:00-19:30 (every 30 min)'."""
        if len(free) <= 8:
            return ", ".join(free)
        mins = [int(x[:2]) * 60 + int(x[3:]) for x in free]
        runs, start = [], 0
        for i in range(1, len(mins) + 1):
            if i == len(mins) or mins[i] - mins[i - 1] != 30:
                runs.append(free[start] if i - 1 == start else f"{free[start]}-{free[i - 1]}")
                start = i
        return ", ".join(runs[:-1]) + (" and " if len(runs) > 1 else "") + runs[-1] + " (every 30 min)"

    def _florist_step(self) -> str:
        s = self.s
        if self.location and not s.get("place_done"):
            q = self._offer_places("florist")
            if q:
                return q
        items = s.get("items") or {}
        if not items:
            cat = self.tool("list_flowers")[0]["flowers"]
            lst = "\n".join(f"  - {f['color']} {f['name']} - Rs {f['price_per_stem']:.0f}/stem" for f in cat)
            tip = MOOD_FLOWER_TIP if self.mood else ""
            return self._ask("items", f"Lovely! {tip}Which flowers and how many?\n{lst}")
        missing = [it["flower"] for it in items.values() if not it["qty"]]
        if missing:
            f = missing[0]
            return self._ask("qty", f"How many {f['color'].lower()} {f['name'].lower()}s would you like?")
        if "date" not in s:
            return self._ask("date", "Which date should we deliver?")
        slots, err = self.tool("check_delivery_slots", date=s["date"])
        if err:
            s.pop("date")
            return self._ask("date", f"{slots['error']} Which other date?")
        nice = date.fromisoformat(s["date"]).strftime("%A, %d %b")
        if s.get("slot") not in slots["available_slots"]:
            s.pop("slot", None)
            return self._ask("slot", f"Delivery windows on {nice}: {', '.join(slots['available_slots'])}. "
                                     "Which one?", options=slots["available_slots"])
        if "address" not in s:
            return self._ask("address", "What's the delivery address?")
        if "name" not in s or "phone" not in s:
            need = " and ".join(x for x in ("name", "phone number") if x.split()[0] not in s)
            return self._ask("name_phone", f"And your {need}?")
        if "card" not in s:
            if self.mood:
                self.card_suggestion = CHEER_CARD
                return self._ask("card", f"Would you like a message on the card? How about: \"{CHEER_CARD}\" "
                                         "(say 'yes' to use it, type your own, or 'no')")
            return self._ask("card", "Would you like a message on the card? (type it, or say 'no')")
        total = sum(it["qty"] * it["flower"]["price_per_stem"] for it in items.values())
        lines = ", ".join(f"{it['qty']} {it['flower']['color']} {it['flower']['name']}" for it in items.values())
        self.confirming, self.asked = True, None
        return (f"Please confirm:\n  - Flowers: {lines}\n  - Total: Rs {total:.0f}\n  - Delivery: {nice}, "
                f"{s['slot']}\n  - Address: {s['address']}\n  - Customer: {s['name']} ({s['phone']})\n"
                + (f"  - Shop: {s['place']['name']} (real shop; demo order, nothing is sent to them)\n"
                   if s.get("place") else "") +
                f"  - Card: {s['card'] or '(none)'}\nShall I place the order? (yes/no)")

    # ---------------------------------------------------------- action
    def _book(self) -> str:
        s, self.confirming = self.s, False
        if self.domain == "clinic":
            data, err = self.tool("book_appointment", patient_name=s["name"], phone=s["phone"],
                                  doctor_id=s["doctor"]["id"], date=s["date"], time=s["time"],
                                  reason=s["reason"])
            if err:
                s.pop("time", None)
                return f"Sorry: {data['error']}\n" + self._next_step()
            real = s.get("place")
            self.reset()
            note = (f" (Demo booking: nothing was sent to them. To book for real, call "
                    f"{real['phone'] or 'the clinic'}.)" if real else " Please arrive 10 minutes early.")
            return (f"Booked! Appointment #{data['appointment_id']} with {data['doctor']} on "
                    f"{data['date']} at {data['time']}.{note}")
        items = [{"flower_id": fid, "quantity": it["qty"]} for fid, it in s["items"].items()]
        data, err = self.tool("place_order", customer_name=s["name"], phone=s["phone"], items=items,
                              delivery_date=s["date"], delivery_slot=s["slot"], address=s["address"],
                              card_message=s["card"], shop=(s.get("place") or {}).get("name"))
        if err:
            return f"Sorry: {data['error']} What would you like to change?"
        shop = s.get("place")
        self.reset()
        note = f" (Demo order for {shop['name']}: nothing was sent to them.)" if shop else ""
        return (f"Order placed! Order #{data['order_id']}, total Rs {data['total_inr']:.0f}, "
                f"delivering {data['delivery_date']} ({data['delivery_slot']}).{note}")
