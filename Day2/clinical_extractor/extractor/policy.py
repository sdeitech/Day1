"""Provenance policy: decides what survives from the LLM output.

  extracted + grounded  -> keep value
  extracted + NOT grounded -> downgraded to inferred
  inferred              -> value dropped (null), candidate kept in `flags` for audit
  missing               -> null
Then mandatory-field rules decide ACCEPT / REJECT.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .grounding import check_field, find_span
from .schema import (LIST_FIELDS, MANDATORY_FIELDS, MANDATORY_MED_FIELDS, SCALAR_FIELDS,
                     LLMExtraction, LLMField, Status)

_INT_FIELDS = {"age", "bp_systolic", "bp_diastolic"}


@dataclass
class PolicyResult:
    record: dict[str, Any]
    provenance: dict[str, dict] = field(default_factory=dict)
    flags: list[dict] = field(default_factory=list)
    reasons: list[str] = field(default_factory=list)


class _Resolver:
    def __init__(self, transcript: str, out: PolicyResult):
        self.transcript = transcript
        self.out = out

    def scalar(self, path: str, kind: str, f: LLMField) -> Any:
        """Resolve one field to its final value (or None), recording provenance + flags."""
        status, reason = f.status, f.note
        if status == Status.EXTRACTED:
            problem = check_field(kind, f.value, f.evidence, self.transcript)
            if problem:
                status, reason = Status.INFERRED, f"downgraded: {problem}"

        value: Any = None
        if status == Status.EXTRACTED:
            value = f.value.strip()
            if kind in _INT_FIELDS:
                try:
                    value = int(value)
                except ValueError:
                    status, reason, value = Status.INFERRED, f"downgraded: '{f.value}' is not a whole number", None
            elif kind in ("sex", "action"):
                value = value.lower()

        evidence = f.evidence if status != Status.MISSING else None
        span = find_span(evidence, self.transcript)
        self.out.provenance[path] = {
            "status": status.value,
            "evidence": evidence,
            "span": list(span) if span else None,  # char offsets in the transcript
            "value": value,                         # value kept in the record
            "claimed_by_model": f.status.value,     # what the model said before checks
        }
        if status == Status.INFERRED:
            self.out.flags.append({"field": path, "candidate": f.value, "evidence": f.evidence,
                                   "reason": reason or "inferred by model"})
        return value


def apply_policy(llm: LLMExtraction, transcript: str) -> PolicyResult:
    out = PolicyResult(record={})
    r = _Resolver(transcript, out)

    values = {name: r.scalar(name, name, getattr(llm, name)) for name in SCALAR_FIELDS}
    rec = out.record
    for name in MANDATORY_FIELDS + ["diagnosis", "follow_up_date"]:
        rec[name] = values[name]
    rec["vitals"] = {"bp_systolic": values["bp_systolic"], "bp_diastolic": values["bp_diastolic"]}

    # Free-text lists: keep only grounded, explicitly stated items.
    for name in LIST_FIELDS:
        kept = []
        for i, item in enumerate(getattr(llm, name)):
            as_field = LLMField(value=item.value, status=item.status, evidence=item.evidence, note=None)
            v = r.scalar(f"{name}[{i}]", name, as_field)
            if v is not None:
                kept.append(v)
        rec[name] = kept

    # Medications: every kept medication needs name, dose, frequency explicitly stated.
    meds = []
    for i, m in enumerate(llm.medications):
        p = f"medications[{i}]"
        med = {k: r.scalar(f"{p}.{k}", k, getattr(m, k)) for k in ["name", "dose", "frequency", "action"]}
        if med["action"] not in (None, "start", "continue", "stop"):
            out.reasons.append(f"{p}.action '{med['action']}' is not one of start/continue/stop")
        label = med["name"] or m.name.value or f"#{i}"
        for k in MANDATORY_MED_FIELDS:
            if med[k] is None:
                out.reasons.append(f"mandatory field '{p}.{k}' for medication '{label}' "
                                   f"is {out.provenance[f'{p}.{k}']['status']}")
        meds.append(med)
    rec["medications"] = meds

    for name in MANDATORY_FIELDS:
        if rec[name] is None:
            out.reasons.append(f"mandatory field '{name}' is {out.provenance[name]['status']}")
    return out
