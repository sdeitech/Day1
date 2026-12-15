"""End-to-end pipeline: input -> gate -> LLM -> grounding/policy -> validation -> result.

Every run returns a `trace`: one entry per pipeline step (what went in, what came out,
how long it took), so you can follow exactly how the input moved through the agent.
"""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from .gate import check_input
from .llm import Extractor, MalformedOutputError
from .policy import apply_policy
from .schema import PatientRecord
from .transcribe import TranscriptionError, transcribe

ACCEPTED, REJECTED = "ACCEPTED", "REJECTED"
PASS, FAIL, SKIP = "pass", "fail", "skipped"


class _Trace:
    def __init__(self):
        self.steps: list[dict] = []
        self._t = time.perf_counter()

    def add(self, step: str, status: str, detail: str, **data):
        now = time.perf_counter()
        self.steps.append({"step": step, "status": status, "detail": detail,
                           "ms": round((now - self._t) * 1000, 1), **({"data": data} if data else {})})
        self._t = now


def _result(status: str, reasons: list[str], trace: _Trace, *, source: str, model: str | None,
            transcript: str | None = None, record: Any = None, provenance=None, flags=None) -> dict:
    trace.add("decision", PASS if status == ACCEPTED else FAIL,
              status if not reasons else f"{status}: {len(reasons)} reason(s)")
    return {
        "status": status,
        "reasons": reasons,
        "record": record,
        "provenance": provenance or {},
        "flags": flags or [],
        "trace": trace.steps,
        "meta": {"source": source, "model": model, "transcript": transcript,
                 "total_ms": round(sum(s["ms"] for s in trace.steps), 1)},
    }


def run(extractor: Extractor, *, text: str | None = None, audio: str | Path | None = None) -> dict:
    if (text is None) == (audio is None):
        raise ValueError("give exactly one of text or audio")
    source = "audio" if audio is not None else "text"
    model = getattr(extractor, "model", None)
    tr = _Trace()

    if audio is not None:
        try:
            text = transcribe(audio)
        except TranscriptionError as e:
            tr.add("transcription", FAIL, str(e))
            return _result(REJECTED, [f"transcription failed: {e}"], tr, source=source, model=model)
        tr.add("transcription", PASS, f"audio transcribed to {len(text)} characters")
    tr.add("input", PASS, f"{source} input received: {len(text or '')} chars, {len((text or '').split())} words")

    # 1. Malformed input -> reject before spending an LLM call.
    gate_reasons = check_input(text)
    if gate_reasons:
        tr.add("input_gate", FAIL, "; ".join(gate_reasons))
        return _result(REJECTED, [f"malformed input: {r}" for r in gate_reasons], tr,
                       source=source, model=model, transcript=text)
    tr.add("input_gate", PASS, "length and character checks passed")

    # 2. LLM extraction (schema-constrained, retried once on invalid output).
    try:
        llm = extractor.extract(text)
    except MalformedOutputError as e:
        tr.add("llm_extraction", FAIL, str(e), model=model)
        return _result(REJECTED, [f"malformed model output: {e}"], tr, source=source, model=model, transcript=text)
    claimed = _count_claims(llm)
    tr.add("llm_extraction", PASS, f"{model} returned schema-valid JSON", model=model, model_claims=claimed)

    if not llm.input_assessment.is_clinical_conversation:
        tr.add("clinical_check", FAIL, llm.input_assessment.reason)
        return _result(REJECTED, [f"malformed input: not a clinical conversation ({llm.input_assessment.reason})"],
                       tr, source=source, model=model, transcript=text)
    tr.add("clinical_check", PASS, llm.input_assessment.reason)

    # 3. Grounding + provenance policy + mandatory fields.
    pol = apply_policy(llm, text)
    downgraded = [fl["field"] for fl in pol.flags if str(fl.get("reason", "")).startswith("downgraded")]
    verified = sum(1 for p in pol.provenance.values() if p["status"] == "extracted")
    tr.add("grounding", FAIL if downgraded else PASS,
           f"{verified} value(s) verified against the transcript; {len(downgraded)} downgraded to inferred",
           downgraded=downgraded)
    tr.add("provenance_policy", FAIL if pol.reasons else PASS,
           f"{len(pol.flags)} inferred value(s) removed from record; {len(pol.reasons)} mandatory-field problem(s)")
    reasons = list(pol.reasons)

    # 4. Strict schema validation of the final record.
    record: Any = pol.record
    if not reasons:
        try:
            record = PatientRecord.model_validate(pol.record).model_dump(mode="json")
            tr.add("schema_validation", PASS, "record matches the target schema")
        except ValidationError as e:
            for err in e.errors():
                loc = ".".join(str(x) for x in err["loc"]) or "record"
                reasons.append(f"schema validation: {loc}: {err['msg']}")
            tr.add("schema_validation", FAIL, f"{len(e.errors())} schema error(s)")
    else:
        tr.add("schema_validation", SKIP, "skipped: mandatory fields already failed")

    status = REJECTED if reasons else ACCEPTED
    return _result(status, reasons, tr, source=source, model=model, transcript=text,
                   record=record, provenance=pol.provenance, flags=pol.flags)


def _count_claims(llm) -> dict:
    counts = {"extracted": 0, "inferred": 0, "missing": 0}
    fields = [getattr(llm, n) for n in ("patient_name", "patient_id", "age", "sex", "chief_complaint", "duration",
                                        "bp_systolic", "bp_diastolic", "diagnosis", "follow_up_date")]
    fields += list(llm.history) + list(llm.investigations)
    for m in llm.medications:
        fields += [m.name, m.dose, m.frequency, m.action]
    for f in fields:
        counts[f.status.value] += 1
    return counts
