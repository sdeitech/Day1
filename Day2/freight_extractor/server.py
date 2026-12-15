"""
Web UI for the Freight Inquiry Extractor (Python's built-in web server, no extra libraries).

Run:   python3 server.py
Open:  http://127.0.0.1:8001
"""

import json
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import extract

HERE = Path(__file__).parent
PAGE = HERE / "static" / "index.html"
SAMPLES = HERE / "samples"
PORT = 8001


class Handler(BaseHTTPRequestHandler):
    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            body = PAGE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif self.path == "/api/samples":
            self.send_json({p.name: p.read_text() for p in sorted(SAMPLES.glob("*.txt"))})
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path != "/api/extract":
            return self.send_json({"error": "not found"}, 404)
        if not extract.GROQ_API_KEY:
            return self.send_json({"error": "GROQ_API_KEY is not set in .env"}, 500)
        length = int(self.headers.get("Content-Length", 0))
        text = json.loads(self.rfile.read(length) or b"{}").get("text", "")
        try:
            record = extract.extract(text, "web ui")
        except (urllib.error.URLError, TimeoutError, KeyError, ValueError) as error:
            return self.send_json({"error": f"AI call failed: {error}"}, 502)
        record["fields"] = list(extract.FIELDS)
        record["mandatory"] = extract.MANDATORY
        self.send_json(record)

    def log_message(self, fmt, *args):
        print(f"  {self.command} {self.path}")


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        raise SystemExit(f"Port {PORT} is already in use - the web UI is probably already running.\n"
                         f"Open http://127.0.0.1:{PORT} in your browser, or stop the other copy first.")
    print(f"Freight extractor web UI: http://127.0.0.1:{PORT}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
