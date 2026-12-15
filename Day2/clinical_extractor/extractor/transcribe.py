"""Voice input: audio file -> transcript text, locally with faster-whisper.

Audio stays on this machine. Install the optional dependency first:
    pip install -r requirements-voice.txt
"""
from __future__ import annotations

import os
from pathlib import Path

WHISPER_MODEL = os.environ.get("WHISPER_MODEL", "small")


class TranscriptionError(RuntimeError):
    pass


def transcribe(audio_path: str | Path, model_size: str = WHISPER_MODEL) -> str:
    path = Path(audio_path)
    if not path.is_file():
        raise TranscriptionError(f"audio file not found: {path}")
    try:
        from faster_whisper import WhisperModel
    except ImportError as e:
        raise TranscriptionError(
            "voice input needs faster-whisper: pip install -r requirements-voice.txt") from e

    model = WhisperModel(model_size, device="auto", compute_type="default")
    segments, _info = model.transcribe(str(path), vad_filter=True)
    text = " ".join(seg.text.strip() for seg in segments).strip()
    if not text:
        raise TranscriptionError("no speech detected in audio")
    return text
