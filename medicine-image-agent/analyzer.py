"""Medicine image analyzer.

Takes a photo of a medicine strip / bottle / prescription and returns
structured info: medicine name, strength, how much to take, how often,
for how many days, and safety warnings.

It now goes through the provider-independent AI gateway. The request and the answer are the same as before.
"""

import asyncio

from ai.contracts import AIRequest, Capability, Document
from ai.gateway import AIGateway, GatewayResult
from extraction import normalize, schemas
from extraction.observability import Trace, new_id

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

RESULT_SCHEMA = schemas.MEDICINE_SCHEMA

DISCLAIMER = (
    "This is AI-generated information, not medical advice. "
    "Always confirm the dose with your doctor or pharmacist."
)


class AnalysisFailed(Exception):
    """Carries the gateway's structured error, so the API can pick the right HTTP status."""

    def __init__(self, result: GatewayResult):
        super().__init__(result.error.get("error_message", "Analysis failed") if result.error else "Analysis failed")
        self.result = result
        self.kind = (result.error or {}).get("error_kind", "unsupported")


async def analyze_image_async(gateway: AIGateway, image_bytes: bytes, media_type: str, correlation_id: str | None = None) -> dict:
    """Analyze a medical image and return structured dosage info."""
    spec = schemas.get("medicine_label")
    trace = Trace(new_id(correlation_id), "medicine_label")
    request = AIRequest(trace.correlation_id, Capability.STRUCTURED_OUTPUT, "medicine_label", SYSTEM_PROMPT, RESULT_SCHEMA,
                        Document(image_bytes, media_type), text="Analyze this image and tell me the dosage details.", max_output_tokens=16000)
    result = await gateway.execute(request, lambda response: normalize.from_response(response, spec))
    trace.step("ai_finished", ok=result.ok, provider=result.provider, attempts=result.summary()["attempt_count"], fallback_used=result.fallback_used)
    trace.finish("done" if result.ok else "failed")
    if not result.ok:
        raise AnalysisFailed(result)
    return result.value.model.model_dump() | {"disclaimer": DISCLAIMER}


def analyze_image(image_bytes: bytes, media_type: str) -> dict:
    """The old synchronous entry point, kept for scripts that import it."""
    from ai.config import build_gateway

    return asyncio.run(analyze_image_async(build_gateway(), image_bytes, media_type))
