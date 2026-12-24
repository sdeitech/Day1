import json, os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import engine

class Handler(BaseHTTPRequestHandler):
    def reply(self, body, kind="application/json", code=200):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlparse(self.path)
        q = parse_qs(url.query)
        if url.path == "/":
            self.reply((Path(__file__).parent / "index.html").read_bytes(), "text/html")
        elif url.path == "/api/report":
            self.reply(engine.report(q.get("tamper", [None])[0]))
        elif url.path == "/api/check":
            evidence = engine.load()
            try:
                values, _ = engine.compute(evidence)
                self.reply(engine.check(q.get("claim", [""])[0], evidence, values))
            except engine.EvidenceError as e:
                self.reply({"accepted": False, "reason": str(e)})
        else:
            self.reply({"error": "not found"}, code=404)

    def log_message(self, *args):
        pass

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"Open http://localhost:{port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
