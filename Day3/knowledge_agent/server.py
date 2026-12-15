"""
Web UI for the Knowledge Agent (Python's built-in web server, no extra libraries).

Run:   python3 server.py
Open:  http://127.0.0.1:8002
"""

import json
import urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import agent
from domains import DOMAINS

HERE = Path(__file__).parent
PORT = 8002


class Handler(BaseHTTPRequestHandler):
    def send(self, body, content_type, status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, status=200):
        self.send(json.dumps(data, default=str, ensure_ascii=False).encode(),
                  "application/json; charset=utf-8", status)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/":
            self.send((HERE / "static" / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif url.path == "/api/users":
            self.send_json({uid: {**u, "domain_name": DOMAINS[u["domain"]]["name"],
                                  "examples": DOMAINS[u["domain"]]["examples"]}
                            for uid, u in agent.USERS.items()})
        elif url.path == "/api/document":
            # Full source document, only if this user is allowed to read it
            q = parse_qs(url.query)
            doc = agent.read_document(q.get("user", [""])[0], q.get("doc_id", [""])[0])
            self.send_json(doc or {"error": "Not available."}, 200 if doc else 404)
        else:
            self.send_json({"error": "not found"}, 404)

    def do_POST(self):
        if self.path != "/api/ask":
            return self.send_json({"error": "not found"}, 404)
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        try:
            self.send_json(agent.ask(body.get("user", ""), body.get("question", "")))
        except (urllib.error.URLError, TimeoutError, ValueError, RuntimeError) as error:
            self.send_json({"error": f"AI call failed: {error}"}, 502)

    def log_message(self, fmt, *args):
        print(f"  {self.command} {self.path.split('?')[0]}")


if __name__ == "__main__":
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        raise SystemExit(f"Port {PORT} is already in use - the web UI is probably already running.\n"
                         f"Open http://127.0.0.1:{PORT} in your browser, or stop the other copy first.")
    print(f"Knowledge Agent web UI: http://127.0.0.1:{PORT}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
