#!/usr/bin/env bash
# One-time setup. Everything stays inside this folder (.venv, data/, logs/).
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -x .venv/bin/python ]; then
  if python3 -m venv .venv 2>/dev/null; then
    echo "Created .venv with python3 -m venv"
  else
    rm -rf .venv
    echo "python3-venv is not installed. Install it with:  sudo apt install python3.12-venv"
    echo "(or install uv: https://docs.astral.sh/uv/ and run: uv venv .venv)"
    exit 1
  fi
fi

if .venv/bin/python -m pip --version >/dev/null 2>&1; then
  .venv/bin/python -m pip install -q -r requirements-dev.txt
else
  uv pip install -q --python .venv/bin/python -r requirements-dev.txt
fi

[ -f .env ] || { cp .env.example .env; chmod 600 .env; echo "Created .env - add your ANTHROPIC_API_KEY"; }
.venv/bin/python main.py --init-db
.venv/bin/python -m pytest -q
echo "Setup complete."
echo "  Try it now, offline:   .venv/bin/python main.py --web --mock   then open http://localhost:8000"
echo "  With Claude:           ant auth login   (or set ANTHROPIC_API_KEY in .env), then: .venv/bin/python main.py --web"
