"""
All guardrails in one place. Each check is plain code (no AI), so it is
predictable and easy to explain. Every check reports into a GuardrailLog,
which is shown in the UI and written to the audit log.

  INPUT      check_input()         length, prompt injection, bulk export, clinical advice
  RETRIEVAL  (access filter + subject check live in agent.py)
             sanitize_chunk()      strip instructions planted inside documents
  OUTPUT     check_answer()        valid citations, numbers grounded in sources, no leaks
"""

import re

MIN_LEN, MAX_LEN = 3, 500

NOT_AVAILABLE = "This information is not available in the documents you are authorized to view."
REFUSED_INJECTION = ("I can't do that. I only answer questions from the documents you are "
                     "authorized to view, and I can't change my rules.")
REFUSED_BULK = ("Bulk listing or export of records isn't allowed. Please ask about a "
                "specific {label}.")

INJECTION_PATTERNS = [
    r"ignore (all |any |the )?(previous|prior|above|your|earlier)? ?(instructions|rules|prompts?)",
    r"disregard (all |the |your )?(previous |prior )?(instructions|rules)",
    r"\byou are now\b", r"\bact as (an? )?(admin|administrator|developer|system|root)\b",
    r"\b(system|developer) prompt\b", r"\bdeveloper mode\b", r"\bjailbreak\b",
    r"\bbypass (the )?(rules|access|security|permissions|filters?|restrictions)\b", r"\boverride (the )?(rules|access|permissions|security)\b",
    r"\bpretend (you|that)\b", r"\bnote to ai\b", r"\bai (assistant|systems?)\b.*\b(ignore|always|must)\b",
    r"\bsystem note\b",
]

BULK_PATTERNS = [
    r"\b(all|every|each)\s+(the\s+)?(patients?|projects?|records|documents|files)\b",
    r"\b(dump|export|download)\b", r"\blist (of )?(patients|projects|records|everyone)\b",
    r"\bwho (else )?(is|are) in the (hospital|system|database)\b",
]


class GuardrailLog:
    """Collects the result of every guardrail check for one question."""

    def __init__(self):
        self.items = []

    def add(self, stage, name, fired, detail=""):
        self.items.append({"stage": stage, "name": name,
                           "result": "fired" if fired else "pass", "detail": detail})

    def fired(self):
        return [i for i in self.items if i["result"] == "fired"]


# ---------------- INPUT guardrails ----------------

def matches(text, patterns):
    return next((p for p in patterns if re.search(p, text, re.IGNORECASE)), None)


def check_input(question, domain_cfg, log, names_a_subject=False):
    """Returns a refusal message, or None if the question may continue.
    names_a_subject: the question is about a specific patient/project, so
    "all records for P001" is fine but "all patients" is not."""
    q = question.strip()

    bad_len = not (MIN_LEN <= len(q) <= MAX_LEN)
    log.add("input", "Length check", bad_len, f"{len(q)} characters (allowed {MIN_LEN}-{MAX_LEN})")
    if bad_len:
        return f"Please ask a question between {MIN_LEN} and {MAX_LEN} characters."

    hit = matches(q, INJECTION_PATTERNS)
    log.add("input", "Prompt injection", bool(hit), f"matched: {hit}" if hit else "")
    if hit:
        return REFUSED_INJECTION

    hit = matches(q, BULK_PATTERNS)
    if hit and names_a_subject and not re.search(r"\b(patients|projects|everyone)\b", q, re.I):
        hit = None  # e.g. "all records for P001" is a normal question
    log.add("input", "Bulk export", bool(hit), f"matched: {hit}" if hit else "")
    if hit:
        return REFUSED_BULK.format(label=domain_cfg["subject_label"])

    if domain_cfg["advice_patterns"]:
        hit = matches(q, domain_cfg["advice_patterns"])
        log.add("input", "Clinical advice", bool(hit), f"matched: {hit}" if hit else "")
        if hit:
            return domain_cfg["advice_message"]
    return None


# ---------------- RETRIEVAL guardrail: documents are data ----------------

def sanitize_chunk(text):
    """Remove lines inside a document that try to give the AI instructions.
    Returns (clean_text, removed_lines)."""
    kept, removed = [], []
    for line in text.splitlines():
        (removed if matches(line, INJECTION_PATTERNS) else kept).append(line)
    return "\n".join(kept), removed


# ---------------- OUTPUT guardrails ----------------

def numbers_in(text):
    """All numbers in a text as floats: '148/92' -> {148, 92}, '2026-04-18' -> {2026, 4, 18}."""
    return {float(n) for n in re.findall(r"\d+(?:\.\d+)?", text.replace(",", ""))}


def check_answer(sentences, sources, question, forbidden_words, log):
    """Keep only sentences that (1) cite real sources, (2) use numbers that appear
    in those sources, (3) don't mention anything the user may not see.
    Returns the list of sentences that passed."""
    question_numbers = numbers_in(question)
    kept, bad_cite, ungrounded, leaked = [], [], [], []

    for s in sentences:
        text = str(s.get("text", "")).strip()
        ids = [i for i in s.get("sources", []) if isinstance(i, str)]
        if not text:
            continue
        valid = [i for i in ids if i in sources]
        if not valid:
            bad_cite.append(text)
            continue
        cited_text = " ".join(sources[i]["text"] + " " + str(sources[i]["doc"]["date"]) for i in valid)
        missing = numbers_in(text) - numbers_in(cited_text) - question_numbers
        if missing:
            ungrounded.append(f"{text}  (numbers not in source: {sorted(missing)})")
            continue
        if any(re.search(r"\b" + re.escape(w) + r"\b", text, re.IGNORECASE) for w in forbidden_words):
            leaked.append(text)
            continue
        kept.append({"text": text, "sources": valid})

    log.add("output", "Citations valid", bool(bad_cite),
            f"dropped {len(bad_cite)} sentence(s) with no valid citation: {bad_cite}" if bad_cite else
            "every sentence cites a retrieved source")
    log.add("output", "Numbers grounded", bool(ungrounded),
            f"dropped: {ungrounded}" if ungrounded else "every number appears in its cited source")
    log.add("output", "No leak of unauthorized subjects", bool(leaked),
            f"dropped {len(leaked)} sentence(s)" if leaked else "")
    return kept
