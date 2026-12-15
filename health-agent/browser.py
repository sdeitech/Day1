"""Opens Google pages in Chrome on this computer. Only Google search and Maps links are ever built."""

import os
import subprocess
import sys
import webbrowser
from urllib.parse import quote_plus


def open_search(query: str, maps: bool = False) -> dict:
    base = "https://www.google.com/maps/search/?api=1&query=" if maps else "https://www.google.com/search?q="
    url = base + quote_plus(query.strip()[:200])
    return {"url": url, "opened": _open(url)}


def _open(url: str) -> bool:
    if os.getenv("AUTO_OPEN_BROWSER", "1") != "1":
        return False
    try:
        if sys.platform == "darwin":
            chrome = subprocess.run(["open", "-a", "Google Chrome", url], capture_output=True, timeout=10)
            if chrome.returncode == 0:
                return True
        return webbrowser.open(url)
    except (OSError, subprocess.SubprocessError, webbrowser.Error):
        return False
