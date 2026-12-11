"""Medicine image analyzer.

Takes a photo of a medicine strip / bottle / prescription and returns
structured info: medicine name, strength, how much to take, how often,
for how many days, and safety warnings.
"""

import base64
import json
import os

import anthropic

MODEL_ID = os.getenv("MODEL_ID", "")

SYSTEM_PROMPT = """You are a careful healthcare assistant that reads medical images
(medicine strips, bottles, labels, or doctor prescriptions).

From the image, identify each medicine and report:
- name and strength (e.g. 500 mg)
- what it is commonly used for
- the dose per intake (e.g. 1 tablet, 5 ml)
- how many times a day and when (before/after food, morning/night)
- for how many days, if written; otherwise the usual course
- the quantity needed for the full course (e.g. 15 tablets)
- important warnings and side effects

Rules:
- If the prescription states a dose, use it exactly and mark source as "prescription".
- Otherwise give the standard adult label dose and mark source as "standard_label".
- If text is unclear, say so instead of guessing.
- If the image is not medical, set is_medical_image to false and leave medicines empty.
- Reply in simple English that a non-doctor can understand."""

RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "is_medical_image": {"type": "boolean"},
        "image_type": {"type": "string"},
        "medicines": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "strength": {"type": "string"},
                    "used_for": {"type": "string"},
                    "dose_per_intake": {"type": "string"},
                    "times_per_day": {"type": "string"},
                    "timing": {"type": "string"},
                    "duration": {"type": "string"},
                    "total_quantity": {"type": "string"},
                    "source": {"type": "string", "enum": ["prescription", "standard_label"]},
                    "warnings": {"type": "array", "items": {"type": "string"}},
                },
                "required": [
                    "name", "strength", "used_for", "dose_per_intake", "times_per_day",
                    "timing", "duration", "total_quantity", "source", "warnings",
                ],
                "additionalProperties": False,
            },
        },
        "notes": {"type": "string"},
    },
    "required": ["is_medical_image", "image_type", "medicines", "notes"],
    "additionalProperties": False,
}

DISCLAIMER = (
    "This is AI-generated information, not medical advice. "
    "Always confirm the dose with your doctor or pharmacist."
)

DEMO_RESULT = {
    "is_medical_image": True,
    "image_type": "medicine strip (demo)",
    "medicines": [
        {
            "name": "Paracetamol",
            "strength": "500 mg",
            "used_for": "Fever and mild to moderate pain",
            "dose_per_intake": "1 tablet",
            "times_per_day": "3 times a day (every 6-8 hours)",
            "timing": "After food",
            "duration": "3 days",
            "total_quantity": "9 tablets",
            "source": "standard_label",
            "warnings": [
                "Do not take more than 4 g (8 tablets) in 24 hours",
                "Avoid alcohol",
                "Consult a doctor if fever lasts more than 3 days",
            ],
        }
    ],
    "notes": "Demo mode: set ANTHROPIC_API_KEY and MODEL_ID in .env for real analysis.",
}


def analyze_image(image_bytes: bytes, media_type: str) -> dict:
    """Analyze a medical image and return structured dosage info."""
    if not os.getenv("ANTHROPIC_API_KEY") or not MODEL_ID:
        return {**DEMO_RESULT, "disclaimer": DISCLAIMER}

    client = anthropic.Anthropic()
    image_b64 = base64.standard_b64encode(image_bytes).decode("utf-8")

    response = client.messages.create(
        model=MODEL_ID,
        max_tokens=16000,
        system=SYSTEM_PROMPT,
        output_config={
            "effort": "medium",
            "format": {"type": "json_schema", "schema": RESULT_SCHEMA},
        },
        messages=[
            {
                "role": "user",
                "content": [
                    {
                        "type": "image",
                        "source": {"type": "base64", "media_type": media_type, "data": image_b64},
                    },
                    {"type": "text", "text": "Analyze this image and tell me the dosage details."},
                ],
            }
        ],
    )

    if response.stop_reason == "refusal":
        raise ValueError("The model declined to analyze this image.")
    if response.stop_reason == "max_tokens":
        raise ValueError("The response was cut off. Please try again.")

    text = next(b.text for b in response.content if b.type == "text")
    result = json.loads(text)
    result["disclaimer"] = DISCLAIMER
    return result
