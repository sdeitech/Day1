"""Live AI writer through the Claude Code CLI. Its output is untrusted until engine.check() accepts it."""
import json, re, shutil, subprocess, tempfile
from pathlib import Path
import engine

MODEL = "haiku"

def cli():
    """CLI on PATH, otherwise the newest copy bundled with the VS Code extension."""
    bundled = Path.home().glob(".vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude")
    found = shutil.which("claude") or max(bundled, key=lambda p: p.stat().st_mtime, default=None)
    if not found:
        raise RuntimeError("Claude CLI not found")
    return str(found)

def write_claims(values, pick):
    figures = {s: {engine.METRICS[k][0]: engine.fmt(v, engine.METRICS[k][1]) for k, v in m.items()} for s, m in values.items()}
    needs = {m[0]: m[3] for m in engine.METRICS.values()}
    prompt = f"""Explain why {pick} was selected as pharmacy benefit supplier. Write 6 short claims.
Figures: {json.dumps(figures)}
Evidence each metric must cite: {json.dumps(needs)}
Every claim must use exactly one of these forms, with nothing added:
<Supplier> <metric> is <value> [EV-xx] [EV-yy]
<Supplier> has the lowest <metric> [EV-xx]
<Supplier> has the highest <metric> [EV-xx]
Return only a JSON array of 6 strings."""
    r = subprocess.run([cli(), "-p", "--model", MODEL, "--tools", ""], input=prompt, capture_output=True,
                       text=True, timeout=45, cwd=tempfile.gettempdir())
    if r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip()[:300] or "Claude CLI failed")
    found = re.search(r"\[\s*\".*\]", r.stdout, re.S)
    claims = json.loads(found[0]) if found else None
    if not isinstance(claims, list) or not all(isinstance(c, str) for c in claims):
        raise RuntimeError("AI did not return a list of claims")
    return claims
