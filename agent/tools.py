"""
Tools the agent can call. Every tool:
  1. checks permissions in code (access.py) before touching data,
  2. computes numbers/trends deterministically (the LLM never does the maths),
  3. returns a `source` path with every fact so the answer can cite it,
  4. writes an audit-log entry.
"""

import json
from datetime import datetime
from pathlib import Path
from statistics import mean

from . import access
from .store import Store, tokenize

LOG_DIR = Path(__file__).resolve().parent.parent / "logs"
NOT_AUTH = "NOT FOUND OR NOT AUTHORIZED: no patient with this ID is available to you."

# Normal ranges + tolerance for a "meaningful" change
VITAL_RULES = {
    "bp_systolic": ((90, 130), 5, "mmHg"),
    "bp_diastolic": ((60, 85), 3, "mmHg"),
    "heart_rate": ((60, 100), 3, "bpm"),
    "spo2": ((95, 100), 1, "%"),
    "temperature_c": ((36.1, 37.5), 0.3, "C"),
    "resp_rate": ((12, 20), 2, "/min"),
    "blood_glucose_mgdl": ((70, 140), 10, "mg/dL"),
    "weight_kg": (None, 1.0, "kg"),
}


def _dist(v, lo, hi):
    if lo is not None and v < lo:
        return lo - v
    if hi is not None and v > hi:
        return v - hi
    return 0.0


def classify(baseline, recent, lo, hi, tol):
    """Return (direction, clinical_assessment) - computed in code, not by the LLM."""
    change = recent - baseline
    direction = "rising" if change > tol else "falling" if change < -tol else "stable"
    if lo is None and hi is None:
        return direction, "not assessed (no fixed normal range; interpret with clinical context)"
    db, dr = _dist(baseline, lo, hi), _dist(recent, lo, hi)
    if dr < db - tol:
        return direction, "IMPROVING (moving towards normal range)"
    if dr > db + tol:
        return direction, "DECLINING (moving away from normal range)"
    return direction, "STABLE (within normal range)" if dr == 0 else "STABLE (but outside normal range)"


class ToolBox:
    def __init__(self, store: Store, user: dict, app: str):
        self.st, self.user, self.app = store, user, app
        self.sources_seen = set()
        self.trace = []

    # ------------------------------------------------------------------ helpers
    def _audit(self, tool, args, outcome):
        LOG_DIR.mkdir(exist_ok=True)
        entry = {"ts": datetime.now().isoformat(timespec="seconds"), "user": self.user["user_id"],
                 "role": self.user["role"], "app": self.app, "tool": tool, "args": args, "outcome": outcome}
        with open(LOG_DIR / "audit.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")

    def _patient(self, patient_id):
        p = self.st.patients.get((patient_id or "").strip().upper())
        if p and access.can_see_patient(self.user, p):
            return p
        return None

    def _cite(self, src):
        self.sources_seen.add(src)
        return src

    # ------------------------------------------------------------------ tools
    def find_patient(self, query: str):
        q = query.strip().lower()
        hits = []
        for p in self.st.patients.values():
            if not access.can_see_patient(self.user, p):
                continue
            name = p["name"].lower()
            if q in (p["patient_id"].lower(), p["mrn"].lower()) or q in name or \
                    any(tok in name.split() for tok in q.split()):
                hits.append({"patient_id": p["patient_id"], "name": p["name"], "mrn": p["mrn"],
                             "ward": p["ward"], "status": p["status"],
                             "source": self._cite(self.st.master_source)})
        if not hits:
            return {"result": "NO MATCH: no patient matching this query is available to you "
                              "(either it does not exist or you are not authorized)."}
        return {"matches": hits}

    def get_patient_profile(self, patient_id: str):
        p = self._patient(patient_id)
        if not p:
            return {"error": NOT_AUTH}
        prof = access.filter_profile(self.user, p)
        for k, v in prof.items():
            if v is None:
                prof[k] = "NOT AVAILABLE (not recorded)"
            elif isinstance(v, list) and not v:
                prof[k] = "None recorded"
        prof["source"] = self._cite(self.st.master_source)
        return prof

    def get_vitals_trend(self, patient_id: str, vitals=None, from_date=None, to_date=None):
        if not access.can_see_category(self.user, "vitals"):
            return {"error": "ACCESS DENIED: your role is not permitted to view vitals."}
        p = self._patient(patient_id)
        if not p:
            return {"error": NOT_AUTH}
        rows = self.st.vitals.get(p["patient_id"], [])
        rows = [r for r in rows if (not from_date or r["date"] >= from_date) and (not to_date or r["date"] <= to_date)]
        if not rows:
            return {"patient_id": p["patient_id"], "result": "NOT AVAILABLE: no vitals recorded for this period."}
        src = self._cite(self.st.vitals_source[p["patient_id"]])
        if isinstance(vitals, str):
            vitals = [vitals]
        wanted = vitals or list(VITAL_RULES)
        out = {"patient_id": p["patient_id"], "patient_name": p["name"], "source": src,
               "period": f"{rows[0]['date']} to {rows[-1]['date']}", "vitals": {}}
        for v in wanted:
            if v not in VITAL_RULES:
                out["vitals"][v] = f"Unknown vital. Valid names: {', '.join(VITAL_RULES)}"
                continue
            series = [(r["date"], float(r[v])) for r in rows if r.get(v) not in ("", None)]
            if not series:
                out["vitals"][v] = "NOT AVAILABLE: no readings recorded"
                continue
            rng, tol, unit = VITAL_RULES[v]
            lo, hi = rng if rng else (None, None)
            k = max(1, min(3, len(series) // 3))
            base, rec = mean(x for _, x in series[:k]), mean(x for _, x in series[-k:])
            direction, assessment = classify(base, rec, lo, hi, tol)
            vals = [x for _, x in series]
            out["vitals"][v] = {
                "unit": unit, "normal_range": f"{lo}-{hi}" if rng else "n/a", "readings": len(series),
                "first": {"date": series[0][0], "value": series[0][1]},
                "latest": {"date": series[-1][0], "value": series[-1][1]},
                "min": min(vals), "max": max(vals),
                "direction": direction, "assessment": assessment,
            }
        return out

    def get_lab_results(self, patient_id: str, test_name: str = None):
        if not access.can_see_category(self.user, "labs"):
            return {"error": "ACCESS DENIED: your role is not permitted to view lab results."}
        p = self._patient(patient_id)
        if not p:
            return {"error": NOT_AUTH}
        rows = [r for r in self.st.labs if r["patient_id"] == p["patient_id"]]
        if test_name:
            t = test_name.lower()
            rows = [r for r in rows if t in r["test"].lower() or t in r["panel"].lower()]
        if not rows:
            what = f"'{test_name}'" if test_name else "any test"
            return {"patient_id": p["patient_id"],
                    "result": f"NOT AVAILABLE: no lab results for {what} in the lab records."}
        tests = {}
        for r in sorted(rows, key=lambda r: r["date"]):
            lo_, hi_ = r["ref_low"], r["ref_high"]
            ref = f"{lo_}-{hi_}" if lo_ is not None and hi_ is not None else f">= {lo_}" if hi_ is None else f"<= {hi_}"
            t = tests.setdefault(r["test"], {"unit": r["unit"], "ref_range": ref,
                                             "results": [], "_lo": r["ref_low"], "_hi": r["ref_high"]})
            t["results"].append({"date": r["date"], "value": r["value"], "flag": r["flag"] or "normal",
                                 "source": self._cite(r["source"])})
        for t in tests.values():
            lo, hi = t.pop("_lo"), t.pop("_hi")
            if len(t["results"]) >= 2:
                first, last = t["results"][0]["value"], t["results"][-1]["value"]
                span = (hi - lo) if (lo is not None and hi is not None) else abs(first)
                _, assessment = classify(first, last, lo, hi, 0.05 * span)
                t["trend"] = f"{first} -> {last}: {assessment}"
            else:
                t["trend"] = "only one result - trend not available"
        return {"patient_id": p["patient_id"], "patient_name": p["name"], "tests": tests}

    def get_medications(self, patient_id: str, active_only: bool = False):
        if not access.can_see_category(self.user, "meds"):
            return {"error": "ACCESS DENIED: your role is not permitted to view medications."}
        p = self._patient(patient_id)
        if not p:
            return {"error": NOT_AUTH}
        meds = self.st.meds.get(p["patient_id"])
        if not meds:
            return {"patient_id": p["patient_id"], "result": "NOT AVAILABLE: no pharmacy records."}
        meds = [m for m in meds if m.get("sensitivity") != "restricted" or access.can_see_restricted(self.user)]
        if active_only:
            meds = [m for m in meds if not m["end_date"]]
        clean = [{k: (v if v not in (None, "") else "-") for k, v in m.items() if k != "sensitivity"}
                 for m in meds]
        return {"patient_id": p["patient_id"], "patient_name": p["name"],
                "source": self._cite(self.st.meds_source[p["patient_id"]]), "medications": clean}

    def search_documents(self, query: str, patient_id: str = None, doc_type: str = None, top_k: int = 5):
        if patient_id and not self._patient(patient_id):
            return {"error": NOT_AUTH}
        cands = []
        for dd in self.st.documents:
            pat = self.st.patients.get(dd.patient_id)
            if not pat or not access.can_see_doc(self.user, dd, pat):
                continue
            if patient_id and dd.patient_id != patient_id.strip().upper():
                continue
            if doc_type and dd.doc_type != doc_type:
                continue
            cands.append(dd)
        k = min(int(top_k or 5), 8)
        if not tokenize(query or ""):   # empty query -> plain listing of the filtered docs, newest first
            hits = [(0, dd) for dd in sorted(cands, key=lambda x: x.date, reverse=True)[:k]]
        else:
            hits = self.st.search(query, cands, top_k=k)
        if not hits:
            msg = "NOT AVAILABLE: no accessible documents match this query."
            if doc_type:
                msg += " Tip: retry WITHOUT doc_type - the information may be inside other document types."
            return {"result": msg}
        return {"documents": [{
            "doc_id": dd.doc_id, "patient_id": dd.patient_id, "patient_name": self.st.patients[dd.patient_id]["name"],
            "doc_type": dd.doc_type, "date": dd.date, "author": dd.author, "source_system": dd.source_system,
            "source": self._cite(dd.source), "text": dd.text[:1500]} for _, dd in hits]}

    def list_patient_documents(self, patient_id: str):
        p = self._patient(patient_id)
        if not p:
            return {"error": NOT_AUTH}
        docs = [dd for dd in self.st.documents if dd.patient_id == p["patient_id"]
                and access.can_see_doc(self.user, dd, p)]
        if not docs:
            return {"patient_id": p["patient_id"], "result": "NOT AVAILABLE: no documents you can access."}
        return {"patient_id": p["patient_id"], "patient_name": p["name"], "documents": [
            {"doc_id": dd.doc_id, "doc_type": dd.doc_type, "date": dd.date, "author": dd.author,
             "source": self._cite(dd.source)} for dd in sorted(docs, key=lambda x: x.date)]}

    # ------------------------------------------------------------------ dispatch
    def call(self, name, args):
        fn = getattr(self, name, None)
        if name not in TOOL_NAMES or fn is None:
            result = {"error": f"Unknown tool {name}"}
        else:
            try:
                result = fn(**args)
            except TypeError as e:
                result = {"error": f"Bad arguments: {e}"}
        outcome = "denied" if "NOT AUTHORIZED" in json.dumps(result) or "ACCESS DENIED" in json.dumps(result) \
            else "ok"
        self._audit(name, args, outcome)
        self.trace.append({"tool": name, "args": args, "result": result})
        return result


VITAL_ENUM = list(VITAL_RULES)
DOC_TYPES = ["clinical_note", "nursing_note", "dietitian_note", "psych_note", "discharge_summary",
             "referral_letter", "imaging_report", "lab_report", "admin_record"]


def _fn(name, desc, props, required):
    return {"type": "function", "function": {"name": name, "description": desc, "parameters": {
        "type": "object", "properties": props, "required": required}}}


PID = {"type": "string", "description": "Patient ID like P001 (use find_patient first if you only have a name)"}

TOOL_SCHEMAS = [
    _fn("find_patient", "Find patients by name, patient ID or MRN. Only returns patients the user may access.",
        {"query": {"type": "string", "description": "Name, ID or MRN"}}, ["query"]),
    _fn("get_patient_profile", "Get demographics, ward, attending doctor, status, diagnosis, allergies.",
        {"patient_id": PID}, ["patient_id"]),
    _fn("get_vitals_trend", "Get vital-sign readings with a pre-computed trend (improving/declining/stable).",
        {"patient_id": PID,
         "vitals": {"type": "array", "items": {"type": "string", "enum": VITAL_ENUM},
                    "description": "Which vitals; omit for all"},
         "from_date": {"type": "string", "description": "YYYY-MM-DD, optional"},
         "to_date": {"type": "string", "description": "YYYY-MM-DD, optional"}}, ["patient_id"]),
    _fn("get_lab_results", "Get lab results over time with pre-computed trend per test.",
        {"patient_id": PID, "test_name": {"type": "string", "description": "e.g. HbA1c, BNP, eGFR, LDL; omit for all"}},
        ["patient_id"]),
    _fn("get_medications", "Get the medication history from the pharmacy system.",
        {"patient_id": PID, "active_only": {"type": "boolean"}}, ["patient_id"]),
    _fn("search_documents", "Keyword search across clinical notes, discharge summaries, referrals, imaging, "
                            "lab reports and admin records. Omit patient_id to search the whole archive. "
                            "Use doc_type only if the user asks for a specific document type - facts such as "
                            "referrals or pending tests are often written inside clinical notes.",
        {"query": {"type": "string"}, "patient_id": PID,
         "doc_type": {"type": "string", "enum": DOC_TYPES}, "top_k": {"type": "integer"}}, ["query"]),
    _fn("list_patient_documents", "List all documents of a patient that the user may access.",
        {"patient_id": PID}, ["patient_id"]),
]
TOOL_NAMES = {t["function"]["name"] for t in TOOL_SCHEMAS}
