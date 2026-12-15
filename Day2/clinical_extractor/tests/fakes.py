"""Canned LLM outputs for the samples, so tests run without an API key."""
from __future__ import annotations

from extractor.llm import MalformedOutputError
from extractor.schema import LLMExtraction

E, I, M = "extracted", "inferred", "missing"


def f(value=None, status=M, evidence=None, note=None):
    return {"value": value, "status": status, "evidence": evidence, "note": note}


def item(value, evidence, status=E):
    return {"value": value, "status": status, "evidence": evidence}


def med(name, dose, freq, action):
    return {"name": name, "dose": dose, "frequency": freq, "action": action}


def base(**overrides) -> dict:
    d = {
        "input_assessment": {"is_clinical_conversation": True, "reason": "doctor-patient consultation"},
        **{k: f() for k in ["patient_name", "patient_id", "age", "sex", "chief_complaint", "duration",
                            "bp_systolic", "bp_diastolic", "diagnosis", "follow_up_date"]},
        "history": [], "medications": [], "investigations": [],
    }
    d.update(overrides)
    return d


COMPLETE = base(
    patient_name=f("Ravi Kumar Sharma", E, "My name is Ravi Kumar Sharma"),
    patient_id=f("MRN-48213", E, "It's MRN-48213"),
    age=f("52", E, "I'm 52 years old"),
    sex=f("male", E, "Yes, male"),
    chief_complaint=f("chest tightness and breathlessness on climbing stairs", E,
                      "I've been having chest tightness and some breathlessness when I climb stairs"),
    duration=f("10 days", E, "For about 10 days now"),
    bp_systolic=f("150", E, "it's 150 over 95"),
    bp_diastolic=f("95", E, "it's 150 over 95"),
    history=[item("type 2 diabetes for five years", "I have type 2 diabetes, diagnosed around five years ago"),
             item("father had a heart attack at 60", "My father had a heart attack at 60"),
             item("allergic to penicillin", "I'm allergic to penicillin")],
    medications=[
        med(f("Metformin", E, "Continue the metformin 500 mg twice daily"),
            f("500 mg", E, "Continue the metformin 500 mg twice daily"),
            f("twice daily", E, "Continue the metformin 500 mg twice daily"),
            f("continue", E, "Continue the metformin 500 mg twice daily")),
        med(f("Ibuprofen", E, "ibuprofen 400 mg three times a day"),
            f("400 mg", E, "ibuprofen 400 mg three times a day"),
            f("three times a day", E, "ibuprofen 400 mg three times a day"),
            f("stop", E, "Please stop the ibuprofen")),
        med(f("Amlodipine", E, "I'm starting you on amlodipine 5 mg once daily in the morning"),
            f("5 mg", E, "I'm starting you on amlodipine 5 mg once daily in the morning"),
            f("once daily in the morning", E, "I'm starting you on amlodipine 5 mg once daily in the morning"),
            f("start", E, "I'm starting you on amlodipine 5 mg once daily in the morning")),
    ],
    investigations=[item("ECG", "I want an ECG today"), item("lipid profile", "a lipid profile"),
                    item("HbA1c", "an HbA1c test")],
    diagnosis=f("stage 2 hypertension with suspected stable angina", E,
                "My working diagnosis is stage 2 hypertension with suspected stable angina"),
    follow_up_date=f("2026-12-28", E, "come back for follow-up on 28 December 2026"),
)

MISSING_FIELDS = base(
    patient_name=f("Anita Desai", E, "Anita Desai."),
    chief_complaint=f("headache and runny nose", E, "I have had a bad headache and a runny nose"),
    duration=f("three days", E, "Since three days"),
    history=[item("mild intermittent fever", "A mild one, on and off")],
    medications=[med(f("Paracetamol", E, "I took some paracetamol"), f(), f(None, M),
                     f("continue", I, "I took some paracetamol", "doctor did not say"))],
    diagnosis=f("viral upper respiratory infection", E, "a viral upper respiratory infection"),
    follow_up_date=f("next week", I, "Come back if it gets worse next week", "relative, conditional"),
)

# A model that (wrongly) claims inferred values as extracted. Code must catch every one.
TRAP_MISBEHAVING = base(
    patient_name=f("Suresh Mehta", E, "Suresh Mehta"),
    patient_id=f("P-7731", E, "Your patient ID is P-7731"),
    age=f("47", E, "You were born in 1979"),                       # computed from birth year
    sex=f("male", E, "Good afternoon, Mr. Mehta"),                # assumed from title
    chief_complaint=f("right knee pain worse on walking", E, "Pain in my right knee, it gets worse when I walk"),
    duration=f("8 days", E, "Since last Monday"),                 # computed from a weekday
    medications=[med(f("Ibuprofen", E, "I'll prescribe something for the pain"),   # invented drug name
                     f("400 mg", E, "I'll prescribe something for the pain"),
                     f("as needed", E, "Take it as needed"),
                     f("start", E, "I'll prescribe something for the pain"))],
    investigations=[item("knee X-ray", "get a knee X-ray")],
    diagnosis=f("osteoarthritis of the right knee", E, "the doctor thinks it is osteoarthritis"),  # fake quote
    follow_up_date=f("2026-12-28", E, "He should come back in two weeks"),
)

NOT_CLINICAL = base(input_assessment={"is_clinical_conversation": False,
                                      "reason": "casual chat about a football match"})


class FakeExtractor:
    model = "fake"

    def __init__(self, payload: dict | Exception):
        self.payload = payload
        self.calls = 0

    def extract(self, transcript: str) -> LLMExtraction:
        self.calls += 1
        if isinstance(self.payload, Exception):
            raise self.payload
        return LLMExtraction.model_validate(self.payload)


def malformed() -> FakeExtractor:
    return FakeExtractor(MalformedOutputError("model output failed schema validation"))
