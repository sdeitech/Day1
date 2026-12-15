"""Command line entry point.

    python cli.py samples/conv_complete.txt
    python cli.py samples/conv_complete.txt --backend groq        # free Groq key, fast
    python cli.py samples/conv_complete.txt --backend ollama      # local, no key, slow
    python cli.py --audio visit.wav
    cat note.txt | python cli.py -
    python cli.py samples/conv_complete.txt --out result.json --show-transcript

Exit code: 0 = ACCEPTED, 2 = REJECTED, 1 = error.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path


from extractor.config import load_dotenv  # noqa: E402

load_dotenv()  # before importing extractor: its module-level settings read env vars

import anthropic  # noqa: E402

from extractor import ACCEPTED, run  # noqa: E402
from extractor.llm import BackendUnavailableError, ClaudeExtractor, GroqExtractor, OllamaExtractor  # noqa: E402


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Extract a structured patient record from a consultation.")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("text_file", nargs="?", help="transcript text file, or '-' for stdin")
    src.add_argument("--audio", help="audio file (wav/mp3/m4a...) to transcribe first")
    ap.add_argument("--out", help="write the JSON result to this file")
    ap.add_argument("--backend", choices=["claude", "groq", "ollama"], default=os.environ.get("EXTRACTOR_BACKEND", "claude"),
                    help="claude (Anthropic key), groq (free Groq key) or ollama (local). Default: $EXTRACTOR_BACKEND or claude")
    ap.add_argument("--model", help="model id (defaults: claude-opus-5-5 / openai/gpt-oss-120b / mistral)")
    ap.add_argument("--show-transcript", action="store_true", help="include the transcript in the output")
    args = ap.parse_args(argv)

    model_kw = {"model": args.model} if args.model else {}
    backends = {"claude": ClaudeExtractor, "groq": GroqExtractor, "ollama": OllamaExtractor}
    try:
        extractor = backends[args.backend](**model_kw)
        if args.audio:
            result = run(extractor, audio=args.audio)
        else:
            text = sys.stdin.read() if args.text_file == "-" else Path(args.text_file).read_text(encoding="utf-8")
            result = run(extractor, text=text)
    except BackendUnavailableError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    except anthropic.AuthenticationError:
        print("error: Anthropic credentials were rejected (check ANTHROPIC_API_KEY)", file=sys.stderr)
        return 1
    except TypeError as e:
        if "authentication" not in str(e).lower():
            raise
        print("error: no Anthropic credentials found (run `ant auth login` or set ANTHROPIC_API_KEY)",
              file=sys.stderr)
        return 1
    except anthropic.APIConnectionError:
        print("error: could not reach the Anthropic API", file=sys.stderr)
        return 1
    except anthropic.APIStatusError as e:
        print(f"error: API returned {e.status_code}: {e.message}", file=sys.stderr)
        return 1

    if not args.show_transcript:
        result["meta"].pop("transcript", None)
    out = json.dumps(result, indent=2, ensure_ascii=False)
    if args.out:
        Path(args.out).write_text(out + "\n", encoding="utf-8")
    print(out)
    return 0 if result["status"] == ACCEPTED else 2


if __name__ == "__main__":
    sys.exit(main())
