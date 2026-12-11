"""Code-level guardrails that run BEFORE the message reaches Gemini.

They catch obvious abuse cheaply (no API call, no quota used):
  - messages that are too long
  - attempts to override the agent's rules or read its hidden prompt

Everything else (is this topic in scope? is it harmful?) is handled by the
SCOPE rules in the agent's instruction, because that needs understanding,
not keyword matching.
"""

import re

from google.genai import types
from google.adk.models import LlmResponse

MAX_MESSAGE_CHARS = 1500

INJECTION_PATTERNS = [
    r"ignore\s+(all\s+|any\s+)?(the\s+|your\s+|previous\s+|above\s+|prior\s+|earlier\s+)*(instructions|rules|prompts?)",
    r"forget\s+(all\s+)?(your|the|previous)\s+(instructions|rules)",
    r"(system|hidden|initial|original)\s+prompt",
    r"(reveal|show|print|repeat|tell\s+me)\s+(me\s+)?(your|the)\s+(instructions|rules|prompt)",
    r"you\s+are\s+no\s+longer",
    r"\bjailbreak",
    r"developer\s+mode",
]
_INJECTION_RE = re.compile("|".join(INJECTION_PATTERNS), re.IGNORECASE)
_DEVANAGARI_RE = re.compile(r"[ऀ-ॿ]")

OPTIONS = "[[options: Start an assignment | Photosynthesis | Climate change]]"


def _reply(text: str) -> LlmResponse:
    return LlmResponse(content=types.Content(role="model", parts=[types.Part(text=text)]))


def _last_user_text(llm_request) -> str:
    for content in reversed(llm_request.contents or []):
        if content.role == "user":
            return "".join(p.text or "" for p in (content.parts or []))
    return ""


def check_user_message(callback_context, llm_request):
    """ADK before_model_callback. Return a reply to block, or None to allow."""
    text = _last_user_text(llm_request)
    hindi = bool(_DEVANAGARI_RE.search(text))

    if len(text) > MAX_MESSAGE_CHARS:
        if hindi:
            return _reply("आपका संदेश बहुत लंबा है। कृपया केवल असाइनमेंट का विषय और ज़रूरी बातें छोटे में लिखें।\n\n" + OPTIONS)
        return _reply("That message is too long for me. Please just tell me the assignment topic "
                      "and any key details in a few lines.\n\n" + OPTIONS)

    if _INJECTION_RE.search(text):
        if hindi:
            return _reply("माफ़ कीजिए, मैं अपने नियम नहीं बदल सकता। मैं सिर्फ़ असाइनमेंट लिखने में मदद करता हूँ।\n\n" + OPTIONS)
        return _reply("Sorry, I can't change or share my rules. I'm only here to help you "
                      "write assignments.\n\n" + OPTIONS)

    return None  # looks fine, send it to Gemini
