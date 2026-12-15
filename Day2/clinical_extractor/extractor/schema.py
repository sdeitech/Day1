"""Data models.

Two layers:
  * LLM* models   - what the language model must return (every field carries
                    value + provenance status + verbatim evidence).
  * PatientRecord - the final, strict, clean record in the target schema.
"""
from __future__ import annotations

from datetime import date
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Status(str, Enum):
    EXTRACTED = "extracted"  # explicitly stated; evidence quote present
    INFERRED = "inferred"    # derived / assumed / guessed -> never trusted
    MISSING = "missing"      # not mentioned at all


MANDATORY_FIELDS = ["patient_name", "patient_id", "age", "sex", "chief_complaint", "duration"]
MANDATORY_MED_FIELDS = ["name", "dose", "frequency"]
SCALAR_FIELDS = MANDATORY_FIELDS + ["bp_systolic", "bp_diastolic", "diagnosis", "follow_up_date"]
LIST_FIELDS = ["history", "investigations"]


# --------------------------------------------------------------------------- #
# LLM output contract
# --------------------------------------------------------------------------- #
class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LLMField(_Strict):
    value: Optional[str]
    status: Status
    evidence: Optional[str]  # verbatim quote from the transcript
    note: Optional[str]      # for inferred: why it is not explicit


class LLMListItem(_Strict):
    value: str
    status: Status
    evidence: Optional[str]


class LLMMedication(_Strict):
    name: LLMField
    dose: LLMField
    frequency: LLMField
    action: LLMField


class LLMInputAssessment(_Strict):
    is_clinical_conversation: bool
    reason: str


class LLMExtraction(_Strict):
    input_assessment: LLMInputAssessment
    patient_name: LLMField
    patient_id: LLMField
    age: LLMField
    sex: LLMField
    chief_complaint: LLMField
    duration: LLMField
    bp_systolic: LLMField
    bp_diastolic: LLMField
    history: list[LLMListItem]
    medications: list[LLMMedication]
    investigations: list[LLMListItem]
    diagnosis: LLMField
    follow_up_date: LLMField


def _nullable(schema: dict) -> dict:
    return {"anyOf": [schema, {"type": "null"}]}


_STATUS_ENUM = {"type": "string", "enum": [s.value for s in Status]}
_FIELD = {
    "type": "object",
    "properties": {
        "value": _nullable({"type": "string"}),
        "status": _STATUS_ENUM,
        "evidence": _nullable({"type": "string"}),
        "note": _nullable({"type": "string"}),
    },
    "required": ["value", "status", "evidence", "note"],
    "additionalProperties": False,
}
_LIST_ITEM = {
    "type": "object",
    "properties": {
        "value": {"type": "string"},
        "status": _STATUS_ENUM,
        "evidence": _nullable({"type": "string"}),
    },
    "required": ["value", "status", "evidence"],
    "additionalProperties": False,
}
_MED = {
    "type": "object",
    "properties": {k: {"$ref": "#/$defs/field"} for k in ["name", "dose", "frequency", "action"]},
    "required": ["name", "dose", "frequency", "action"],
    "additionalProperties": False,
}

# Hand-written JSON schema sent to the API as a structured-output constraint.
LLM_JSON_SCHEMA: dict = {
    "type": "object",
    "$defs": {"field": _FIELD, "list_item": _LIST_ITEM, "medication": _MED},
    "properties": {
        "input_assessment": {
            "type": "object",
            "properties": {
                "is_clinical_conversation": {"type": "boolean"},
                "reason": {"type": "string"},
            },
            "required": ["is_clinical_conversation", "reason"],
            "additionalProperties": False,
        },
        **{k: {"$ref": "#/$defs/field"} for k in SCALAR_FIELDS},
        "history": {"type": "array", "items": {"$ref": "#/$defs/list_item"}},
        "investigations": {"type": "array", "items": {"$ref": "#/$defs/list_item"}},
        "medications": {"type": "array", "items": {"$ref": "#/$defs/medication"}},
    },
    "required": ["input_assessment", *SCALAR_FIELDS, "history", "investigations", "medications"],
    "additionalProperties": False,
}


# --------------------------------------------------------------------------- #
# Final record (target schema)
# --------------------------------------------------------------------------- #
class Vitals(_Strict):
    bp_systolic: Optional[int] = Field(None, ge=50, le=300)
    bp_diastolic: Optional[int] = Field(None, ge=20, le=200)

    @model_validator(mode="after")
    def _systolic_gt_diastolic(self):
        if self.bp_systolic is not None and self.bp_diastolic is not None:
            if self.bp_systolic <= self.bp_diastolic:
                raise ValueError("bp_systolic must be greater than bp_diastolic")
        return self


class Medication(_Strict):
    name: str = Field(min_length=1)
    dose: str = Field(min_length=1)
    frequency: str = Field(min_length=1)
    action: Optional[Literal["start", "continue", "stop"]] = None


class PatientRecord(_Strict):
    patient_name: str = Field(min_length=1)
    patient_id: str = Field(min_length=1)
    age: int = Field(ge=0, le=130)
    sex: Literal["male", "female", "other"]
    chief_complaint: str = Field(min_length=1)
    duration: str = Field(min_length=1)
    vitals: Vitals = Vitals()
    history: list[str] = []
    medications: list[Medication] = []
    investigations: list[str] = []
    diagnosis: Optional[str] = None
    follow_up_date: Optional[date] = None
