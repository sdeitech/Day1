"""The chat agent.

Order of work for every message:
1. Emergency check in plain code. It never waits for a model.
2. If a key and model are set, the model picks tools and writes the answer.
3. Otherwise simple rules pick the same tools (offline mode).
"""

import json
import os
import re
from datetime import datetime

import anthropic

import browser
import health

MAX_STEPS = 6
EMERGENCY_NUMBER = "112"
AMBULANCE_NUMBER = "108"
MENTAL_HEALTH_NUMBER = "14416"

SYSTEM_PROMPT = """You are a personal health assistant. You help one user follow their medicine schedule,
understand their own readings, and find care.

How to work:
- Use the tools for anything about the user's medicines, doses, readings, report or hospitals. Never make up numbers.
- Record a dose or a reading only when the user clearly says they took it or measured it.
- You cannot book. find_hospitals shows cards, and the user confirms a booking on a card. The hospitals are sample data; say so.
- You cannot add, stop or change medicines. The user does that in the Medicines tab, as their doctor advised.
- Keep personal details out of browser searches.

Safety:
- You do not diagnose. Say what the data shows, what it might relate to, and the next step.
- Never tell the user to start, stop, double or change the dose of a medicine. Send those questions to a doctor or pharmacist.
- For signs of an emergency, tell the user to call 112 (or 108 for an ambulance) first.

Style: reply in the user's language and script (English, Hindi or Hinglish). Short plain text, no markdown."""

TOOLS = [
    {"name": "get_today_schedule", "description": "Today's medicines with time, dose and status: taken, due, missed or upcoming.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "get_missed_doses", "description": "Doses missed in the last N days, newest first.",
     "input_schema": {"type": "object", "properties": {"days": {"type": "integer", "minimum": 1, "maximum": 14}}}},
    {"name": "get_weekly_report", "description": "Last 7 days: doses taken, BP, sugar, sleep and steps compared with the week before, and rule-based suggestions with evidence. Use for health issues, trends and suggestions.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "mark_dose_taken", "description": "Record that the user took one of today's doses.",
     "input_schema": {"type": "object", "properties": {"medicine": {"type": "string"}, "time": {"type": "string", "description": "Scheduled time, HH:MM. Leave out if the user did not say which."}}, "required": ["medicine"]}},
    {"name": "log_reading", "description": "Save readings the user measured today.",
     "input_schema": {"type": "object", "properties": {kind: {"type": "number", "description": f"{label}, {unit}"} for kind, (label, unit, _, _) in health.VITALS.items()}}},
    {"name": "find_hospitals", "description": "Sample hospitals with a free slot tomorrow, matched to a budget in rupees.",
     "input_schema": {"type": "object", "properties": {"budget": {"type": "integer"}, "speciality": {"type": "string", "enum": ["general", "heart", "diabetes", "bone"]}}}},
    {"name": "open_google_search", "description": "Open a Google or Google Maps search in the user's Chrome. Use only when the user asks to search or open something.",
     "input_schema": {"type": "object", "properties": {"query": {"type": "string"}, "maps": {"type": "boolean"}}, "required": ["query"]}},
]

TOOL_LABELS = {
    "get_today_schedule": ("Today's medicine schedule", "Checked what is taken, due and missed today"),
    "get_missed_doses": ("Dose history", "Looked for doses not marked as taken"),
    "get_weekly_report": ("7-day report", "Compared this week with last week"),
    "mark_dose_taken": ("Today's medicine schedule", "Recorded a dose after checking it was due"),
    "log_reading": ("Your readings", "Saved a reading after a range check"),
    "find_hospitals": ("Hospital list (sample data)", "Matched fee and free slots to the budget"),
    "open_google_search": ("Google in Chrome", "Opened a search in Chrome"),
}

SELF_HARM = re.compile(r"suicid|kill (myself|me)\b|end my life|self[- ]?harm|hurt myself|khudkushi|aatmahatya|"
                       r"marna chaht|jeena nahi|jina nahi|आत्महत्या|खुदकुशी", re.I)
EMERGENCY = re.compile(
    r"\bemergency\b|\bemergancy\b|\bemerg[ae]?ncy\b|\bambulance\b|heart attack|\bstroke\b|chest (is )?(pain|hurt|tight)|pain in (my )?chest|"
    r"(can'?t|cannot|can not|unable to|trouble|difficulty|hard to) breath|breathless|unconscious|not breathing|faint(ed|ing)\b|"
    r"seizure|overdose|severe(ly)? bleeding|bleeding (a lot|heavily)|"
    r"(seene|sine|seena|chhati|chati) (me|mein|mai|main).{0,12}dard|"
    r"saa?ns (nahi|nhi|lene|phool|ful)|behosh|bahut khoon|khoon nahi ruk|"
    r"आपातकाल|इमरजेंसी|एम्बुलेंस|सीने में.{0,10}दर्द|सांस नहीं|साँस नहीं|बेहोश", re.I)
HINGLISH = re.compile(r"\b(mera|meri|mere|mujhe|muje|kya|kab|kaunsi|konsi|kitna|kitni|kaise|hai|hain|aaj|nahi|nhi|lena|leni|"
                      r"kiya|liya|li|batao|dikhao|karo|dawai|dawa|goli|kaun|mene|maine)\b", re.I)


class Run:
    """Collects what happened while answering, so the page can show it."""

    def __init__(self):
        self.steps, self.sources, self.cards = [], [], []

    def call(self, name: str, args: dict):
        result = _run_tool(name, args)
        source, step = TOOL_LABELS[name]
        if name == "open_google_search" and not result["opened"]:
            step = "Prepared a search link"
        self.steps.append(step)
        if source not in self.sources:
            self.sources.append(source)
        if name == "find_hospitals":
            self.cards = [c for c in self.cards if c["type"] != "hospitals"] + [{"type": "hospitals", **result}]
        if name == "open_google_search":
            self.cards.append({"type": "link", **result})
        return result

    def answer(self, text: str, mode: str, **extra) -> dict:
        return {"reply": text, "mode": mode, "steps": self.steps, "sources": self.sources, "cards": self.cards, **extra}


def _run_tool(name: str, args: dict):
    if name == "get_today_schedule":
        return health.today()
    if name == "get_missed_doses":
        return health.missed(min(max(int(args.get("days", 7)), 1), 14))
    if name == "get_weekly_report":
        return health.weekly_report()
    if name == "mark_dose_taken":
        return health.mark_taken(args["medicine"], args.get("time"))
    if name == "log_reading":
        return health.log_vitals({k: float(v) for k, v in args.items()})
    if name == "find_hospitals":
        return health.find_hospitals(args.get("budget"), args.get("speciality"))
    if name == "open_google_search":
        return browser.open_search(args["query"], bool(args.get("maps")))
    raise ValueError(f"Unknown tool: {name}")


def llm_ready() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY") and os.getenv("MODEL_ID"))


def chat(messages: list[dict]) -> dict:
    text = messages[-1]["content"]
    hindi = bool(HINGLISH.search(text) or re.search(r"[ऀ-ॿ]", text))

    if SELF_HARM.search(text):
        run = Run()
        run.steps.append("Safety words found, so help numbers are shown first")
        return run.answer(
            f"Mujhe afsos hai ki aap itni takleef me ho. Aap akele nahi ho. Abhi Tele-MANAS {MENTAL_HEALTH_NUMBER} pe call karo (free, 24x7). "
            f"Agar turant khatra hai to {EMERGENCY_NUMBER} pe call karo, aur kisi apne ko paas bula lo." if hindi else
            f"I'm really sorry you are feeling this much pain. You are not alone. Please call Tele-MANAS on {MENTAL_HEALTH_NUMBER} now (free, 24x7). "
            f"If you are in immediate danger, call {EMERGENCY_NUMBER}, and ask someone you trust to stay with you.",
            "safety", emergency="crisis")
    if EMERGENCY.search(text):
        return emergency(hindi)

    if llm_ready():
        run = Run()
        try:
            return _chat_llm(messages, run)
        except anthropic.APIError as error:
            print(f"AI service error: {error}")
            if run.steps:  # Something may already be saved, so do not run it all again.
                return run.answer("The AI service stopped midway. Check the Medicines tab before trying again.", "error")
            return {**_chat_offline(text, hindi), "notice": "AI service is not reachable, so this is an offline answer."}
    return _chat_offline(text, hindi)


def emergency(hindi: bool = False) -> dict:
    """Show the call buttons and open nearby hospitals in Chrome. Budget is never considered here."""
    run = Run()
    run.steps.append("Treated as an emergency, so the AI model was skipped")
    result = run.call("open_google_search", {"query": "emergency hospital near me", "maps": True})
    if hindi:
        text = f"Ye emergency ho sakti hai. Abhi {EMERGENCY_NUMBER} ya ambulance ke liye {AMBULANCE_NUMBER} pe call karo. Akele mat raho aur khud gaadi mat chalao."
        text += " Maine Chrome me paas ke emergency hospital khol diye hain." if result["opened"] else " Neeche link se paas ke hospital dekho."
    else:
        text = f"This may be an emergency. Call {EMERGENCY_NUMBER} now, or {AMBULANCE_NUMBER} for an ambulance. Do not stay alone and do not drive yourself."
        text += " I opened nearby emergency hospitals in Chrome." if result["opened"] else " Use the link below to see nearby hospitals."
    return run.answer(text, "safety", emergency="medical")


# ---------- with a model ----------

def _chat_llm(messages: list[dict], run: Run) -> dict:
    client = anthropic.Anthropic(timeout=60)
    history = [{"role": m["role"], "content": m["content"]} for m in messages]
    system = f"{SYSTEM_PROMPT}\n\nCurrent local time: {datetime.now():%A %Y-%m-%d %H:%M}"

    for _ in range(MAX_STEPS):
        response = client.messages.create(
            model=os.environ["MODEL_ID"], max_tokens=8000, system=system, tools=TOOLS, messages=history,
        )
        if response.stop_reason == "refusal":
            return run.answer("I can't help with that one. Please ask a doctor or pharmacist.", "ai")
        if response.stop_reason != "tool_use":
            text = "".join(b.text for b in response.content if b.type == "text").strip()
            return run.answer(text or "I could not finish that answer. Please ask again.", "ai")

        history.append({"role": "assistant", "content": response.content})
        results = []
        for block in response.content:
            if block.type != "tool_use":
                continue
            try:
                content, failed = json.dumps(run.call(block.name, block.input), ensure_ascii=False), False
            except (ValueError, KeyError, TypeError) as error:
                content, failed = str(error), True
            results.append({"type": "tool_result", "tool_use_id": block.id, "content": content, "is_error": failed})
        history.append({"role": "user", "content": results})
    return run.answer("That took too many steps. Please ask a smaller question.", "ai")


# ---------- offline rules ----------

def _chat_offline(text: str, hindi: bool) -> dict:
    run, t = Run(), text.lower()

    def has(pattern):
        return re.search(pattern, t)

    def say(en, hi):
        return run.answer(hi if hindi else en, "offline")

    # Readings: "bp 130/85", "sugar 140", "slept 6 hours", "4000 steps"
    readings = {}
    if m := has(r"\b(\d{2,3})\s*/\s*(\d{2,3})\b"):
        readings.update(bp_systolic=float(m[1]), bp_diastolic=float(m[2]))
    if m := has(r"sugar\D{0,15}(\d{2,3})\b"):
        readings["sugar_fasting"] = float(m[1])
    if m := has(r"(?:slept|sleep|soya|neend)\D{0,12}(\d{1,2}(?:\.\d)?)"):
        readings["sleep_hours"] = float(m[1])
    if m := has(r"(\d{3,6})\s*(?:steps|kadam)"):
        readings["steps"] = float(m[1])
    if readings:
        try:
            alerts = run.call("log_reading", readings)["alerts"]
        except ValueError as error:
            return say(str(error), f"Save nahi hua: {error}")
        saved = ", ".join(f"{health.VITALS[k][0]} {v:g} {health.VITALS[k][1]}" for k, v in readings.items())
        extra = "\n\n" + "\n".join(alerts) if alerts else ""
        return say(f"Saved for today: {saved}.{extra}", f"Aaj ke liye save ho gaya: {saved}.{extra}")

    # Doses: "I took metformin", "metformin le li"
    name = next((m["name"] for m in health.active_medicines() if m["name"].lower() in t), None)
    question = "?" in t or has(r"\b(did|have|should|can|when|kya|kab|missed|miss|bhul|bhool|nahi|nhi|not|didn'?t)\b")
    if name and not question and has(r"\b(took|taken|had|le li|li|liya|kha li|khali|kha liya|done)\b"):
        try:
            dose = run.call("mark_dose_taken", {"medicine": name})
        except ValueError as error:
            return say(str(error), f"Mark nahi hua: {error}")
        late_en = " It was late, so keep the next dose at its normal time and do not double it." if dose["was_late"] else ""
        late_hi = " Ye late thi, to agli dose apne normal time pe hi lo, double mat karna." if dose["was_late"] else ""
        return say(f"Marked {name} ({dose['time']}) as taken.{late_en}", f"{name} ({dose['time']}) taken mark kar di.{late_hi}")

    if has(r"hospital|clinic|book|appointment|doctor (chahiye|dikha)|budget|₹|\brs\b|rupee"):
        amount = has(r"(?:₹|rs\.?|budget|under|upto|up to|within|below)\D{0,10}(\d[\d,]*)") or has(r"(\d[\d,]*)\s*(?:rs|rupee|₹|tak|ke andar|budget|me\b|mein\b)")
        budget = int(amount[1].replace(",", "")) if amount else None
        speciality = ("heart" if has(r"heart|dil|cardi|\bbp\b") else "diabetes" if has(r"sugar|diabet")
                      else "bone" if has(r"bone|haddi|knee|joint") else None)
        found = run.call("find_hospitals", {"budget": budget, "speciality": speciality})
        limit = f" within ₹{budget}" if budget is not None else ""
        if found["matches"]:
            n = len(found["matches"])
            return say(f"{n} option(s){limit} with a free slot tomorrow, nearest first. These are sample hospitals. Pick a slot below to book.",
                       f"Kal ke liye {n} option mile{f' ₹{budget} ke andar' if budget is not None else ''}, sabse paas wala pehle. Ye sample hospitals hain. Book karne ke liye neeche slot chuno.")
        low = found["cheapest_if_none"]
        if low:
            return say(f"Nothing{limit}. The lowest fee is ₹{low['fee']} at {low['name']}.",
                       f"₹{budget} me koi nahi mila. Sabse kam fee ₹{low['fee']} hai, {low['name']} me.")
        return say("No free slots tomorrow for that.", "Kal ke liye koi slot khali nahi hai.")

    if has(r"\b(google|chrome|search|browser)\b"):
        query = re.sub(r"\b(please|google|chrome|search|browser|open|on|in|for|par|pe|karo|kar|do|kholo|me)\b", " ", t)
        query = re.sub(r"\s+", " ", query).strip() or "health information"
        result = run.call("open_google_search", {"query": query})
        if result["opened"]:
            return say(f'I searched Google for "{query}" in Chrome.', f'Chrome me "{query}" search kar diya.')
        return say(f'Use the link below to search for "{query}".', f'"{query}" search karne ke liye neeche link dabao.')

    if has(r"\bmiss|bhool|bhul|chhoot|chhut|forgot|skipped"):
        found = run.call("get_missed_doses", {"days": 7})
        if not found:
            return say("No missed doses in the last 7 days.", "Pichhle 7 din me koi dose miss nahi hui.")
        lines = "\n".join(f"• {datetime.fromisoformat(d['date']):%a %d %b}, {d['time']}: {d['name']}" for d in found)
        return say(f"You missed {len(found)} dose(s) in the last 7 days:\n{lines}\n\nDo not double the next dose. Ask your pharmacist if you are unsure about a late one.",
                   f"Pichhle 7 din me {len(found)} dose miss hui:\n{lines}\n\nAgli dose double mat karna. Late dose ke baare me doubt ho to pharmacist se poocho.")

    if has(r"report|week|hafte|hafta|summary|health|issue|suggest|advice|problem|improve|trend|\bbp\b|blood pressure|sugar|sleep|neend|steps|sehat"):
        report = run.call("get_weekly_report", {})
        items = report["suggestions"]
        lines = "\n\n".join(f"{i}. {s['title']}\n{s['evidence']}\n→ {s['advice']}" for i, s in enumerate(items, 1))
        score = f"{report['taken']}/{report['total']}" + (f" ({report['adherence']}%)" if report["total"] else "")
        return say(f"Last 7 days: {score} doses taken.\n\n{lines or 'No concerns found in the data you logged.'}\n\nThis is not a diagnosis. Show the Weekly report tab to your doctor.",
                   f"Pichhle 7 din: {score} dose li.\n\n{lines or 'Aapke data me koi chinta wali baat nahi mili.'}\n\nYe diagnosis nahi hai. Weekly report tab apne doctor ko dikhao.")

    if has(r"medicine|tablet|dawa|dawai|goli|pill|dose|schedule|\bnext\b|\bdue\b|\btoday\b|\baaj\b") or name:
        schedule = run.call("get_today_schedule", {})
        if not schedule:
            return say("No medicines are scheduled today. Add them in the Medicines tab.", "Aaj koi medicine nahi hai. Medicines tab me add karo.")
        words = {"taken": "taken", "due": "take now", "missed": "missed", "upcoming": "later"}
        words_hi = {"taken": "le li", "due": "abhi leni hai", "missed": "miss hui", "upcoming": "baad me"}
        w = words_hi if hindi else words
        lines = "\n".join(f"• {d['time']}  {d['name']}, {d['dose']}, {d['instructions'].lower()} ({w[d['status']]})" for d in schedule)
        return say(f"Today's medicines:\n{lines}", f"Aaj ki medicines:\n{lines}")

    return say("I can tell you today's medicines, missed doses, your weekly report and suggestions, or find a hospital in your budget. "
               "You can also tell me \"BP 130/85\" or \"I took Metformin\". Free questions need an AI key in .env.",
               "Main aaj ki medicines, missed doses, weekly report aur suggestions bata sakta hoon, ya budget me hospital dhoondh sakta hoon. "
               "Aap \"BP 130/85\" ya \"Metformin le li\" bhi bol sakte ho. Baaki khule sawaalon ke liye .env me AI key chahiye.")
