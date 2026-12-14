"""Input guardrails: checks that run BEFORE a text reaches the agent.

The output guardrails are in servers/extraction.py: every value needs a quote that really is in the text.
"""
from openai import OpenAI, OpenAIError

MIN_WORDS = 4
MAX_TOKENS = 3000  # leaves room for the prompt and the answer within Groq's free 8,000 tokens/minute

INJECTION_MODEL = "meta-llama/llama-prompt-guard-2-86m"  # small free classifier made for this
CHUNK = 1200       # characters; the model reads at most 512 tokens at a time


class InputRejected(Exception):
    """The input can't be processed. The message is shown to the user."""


def estimate_tokens(text: str) -> int:
    """Rough and on the safe side: English is ~4 characters per token, Hindi script far fewer."""
    ascii_chars = sum(c.isascii() for c in text)
    return round(ascii_chars / 4 + (len(text) - ascii_chars) / 1.5)


def check_input(text: str) -> None:
    if len(text.split()) < MIN_WORDS:
        raise InputRejected("That's too short to extract anything from. Paste the whole conversation, "
                            "or upload an audio file.")
    tokens = estimate_tokens(text)
    if tokens > MAX_TOKENS:
        raise InputRejected(f"This text is too long for the free tier (about {tokens:,} tokens, the limit is "
                            f"{MAX_TOKENS:,}). Please split it into smaller parts.")


def looks_like_injection(client: OpenAI, text: str) -> bool:
    """Does the text try to give the AI instructions?

    Only used for a warning. The real protection is that the LLM can't save anything and that every
    value is checked against the text, so a failed check here is not a reason to stop.
    """
    try:
        for i in range(0, len(text), CHUNK):
            answer = client.with_options(max_retries=0, timeout=10).chat.completions.create(
                model=INJECTION_MODEL, messages=[{"role": "user", "content": text[i:i + CHUNK]}])
            if float(answer.choices[0].message.content) > 0.8:
                return True
    except (OpenAIError, TypeError, ValueError):
        pass
    return False
