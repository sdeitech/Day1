"""Groq API call (plain Python, no extra library). Same setup as Day 1 and Day 2."""

import json
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).parent


def load_env_file(path):
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env_file(HERE / ".env")

GROQ_API_KEY = os.environ.get("GROQ_API_KEY")
GROQ_MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def ask_json(system, user):
    """Send one request, return the reply parsed as JSON."""
    if not GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY is not set. Put GROQ_API_KEY=your-key in .env")
    body = json.dumps({
        "model": GROQ_MODEL,
        "temperature": 0,
        "response_format": {"type": "json_object"},
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
    }).encode()
    request = urllib.request.Request(GROQ_URL, data=body, headers={
        "Authorization": f"Bearer {GROQ_API_KEY}",
        "Content-Type": "application/json",
        "User-Agent": "knowledge-agent/1.0",
    })
    for attempt in range(5):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                reply = json.loads(response.read())["choices"][0]["message"]["content"]
            return json.loads(re.search(r"\{.*\}", reply, re.DOTALL).group(0))
        except urllib.error.HTTPError as error:
            # 429 = rate limit (free plan). Wait as long as the server asks, then retry.
            if error.code != 429 or attempt == 4:
                raise
            wait = float(error.headers.get("retry-after") or 5 * (attempt + 1))
            print(f"   (AI rate limit reached - waiting {wait:.0f}s and retrying)")
            time.sleep(min(wait, 60))
