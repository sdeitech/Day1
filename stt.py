"""Speech to text with Whisper on Groq (free tier, same API key as the LLM).

Besides the text we keep the timing of each segment. That way a field can be traced back not only
to a position in the transcript, but also to the second in the recording.
"""
from openai import OpenAI, RateLimitError

from guardrails import InputRejected

MODELS = ["whisper-large-v3-turbo", "whisper-large-v3"]  # second one = fallback when rate limited
AUDIO_TYPES = ["mp3", "wav", "m4a", "ogg", "flac", "webm", "mp4"]
MAX_MB = 25  # Groq's free-tier limit per file


def transcribe(client: OpenAI, filename: str, data: bytes, language: str | None = None) -> dict:
    """Returns {"text", "segments", "unclear", "model"}. Raises InputRejected if the file is unusable."""
    if not data:
        raise InputRejected("The audio file is empty.")
    if len(data) > MAX_MB * 1024 * 1024:
        raise InputRejected(f"The audio file is {len(data) / 1024 / 1024:.0f} MB. The limit is {MAX_MB} MB; "
                            "please upload a shorter or compressed file.")

    for model in MODELS:
        try:
            response = client.audio.transcriptions.create(
                model=model, file=(filename, data), response_format="verbose_json", temperature=0,
                **({"language": language} if language else {}))
            break
        except RateLimitError:
            if model == MODELS[-1]:
                raise

    # Build the text from the segments, so we know exactly where each segment sits in it.
    text, segments, unclear = "", [], []
    for raw in (s if isinstance(s, dict) else s.model_dump() for s in response.segments or []):
        piece = raw["text"].strip()
        if not piece or raw.get("no_speech_prob", 0) > 0.8:  # Whisper invents words during silence
            continue
        text += " " if text else ""
        segments.append({"start": len(text), "end": len(text) + len(piece),
                         "from_sec": round(raw["start"], 1), "to_sec": round(raw["end"], 1)})
        text += piece
        if raw.get("avg_logprob", 0) < -0.8:
            unclear.append(piece)
    if not text:
        raise InputRejected("No speech was found in this audio file.")
    return {"text": text, "segments": segments, "unclear": unclear, "model": model}
