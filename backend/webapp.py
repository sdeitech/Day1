#!/usr/bin/env python3
"""Executable entry point for the browser-based booking agent frontend.

Serves the backing API (`booking_agent.web:app`) and, once built
(`npm --prefix ../frontend run build`), the React frontend's static
files from `../web/dist`, on one port. Requires an LLM API key matching
LLM_MODEL's provider to be set (see .env.example); session creation
fails with a clear error otherwise.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

_SRC_DIR = str(Path(__file__).resolve().parent / "src")
sys.path.insert(0, _SRC_DIR)
os.environ["PYTHONPATH"] = _SRC_DIR + os.pathsep + os.environ.get("PYTHONPATH", "")

import uvicorn


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the booking agent web frontend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--reload", action="store_true", help="Auto-reload on code changes (development only)")
    args = parser.parse_args()

    print(f"Serving the booking agent UI at http://{args.host}:{args.port}")
    uvicorn.run("booking_agent.web:app", host=args.host, port=args.port, reload=args.reload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
