"""Upload checks. The file's own bytes decide its type; the browser's claim is only compared against them."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

MAX_DOCUMENT = 10 * 1024 * 1024  # 10 MB
SIGNATURES = [
    (b"%PDF-", "application/pdf"), (b"\x89PNG\r\n\x1a\n", "image/png"), (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"), (b"GIF89a", "image/gif"), (b"II*\x00", "image/tiff"), (b"MM\x00*", "image/tiff"),
]
# PDF features that can run code or carry hidden files. Pharmacy invoices and contracts do not need them.
ACTIVE_PDF = [b"/JavaScript", b"/JS", b"/Launch", b"/EmbeddedFile", b"/OpenAction", b"/AA", b"/XFA", b"/RichMedia"]


class FileRejected(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


@dataclass
class CheckedFile:
    content: bytes
    media_type: str
    filename: str
    sha256: str
    size: int


def sniff(data: bytes) -> str | None:
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return next((kind for magic, kind in SIGNATURES if data.startswith(magic)), None)


def safe_name(name: str | None) -> str:
    base = re.split(r"[\\/]", name or "document")[-1]
    return (re.sub(r"[^A-Za-z0-9._-]", "_", base)[:80] or "document").lstrip(".") or "document"


def check(data: bytes, declared: str | None, filename: str | None, allowed: set[str], limit: int = MAX_DOCUMENT) -> CheckedFile:
    if not data:
        raise FileRejected("empty_file", "The file is empty.")
    if len(data) > limit:
        raise FileRejected("file_too_large", f"The file is larger than {limit // (1024 * 1024)} MB.")
    actual = sniff(data)
    if actual is None or actual not in allowed:
        raise FileRejected("unsupported_type", "Only " + ", ".join(sorted(t.split("/")[1].upper() for t in allowed)) + " files are accepted.")
    if declared and declared not in ("application/octet-stream", actual) and not (declared == "image/jpg" and actual == "image/jpeg"):
        raise FileRejected("type_mismatch", "The file content does not match its declared type.")
    if actual == "application/pdf":
        if any(re.search(re.escape(token) + rb"(?![A-Za-z])", data) for token in ACTIVE_PDF):
            raise FileRejected("active_content", "PDFs with scripts, actions or attached files are not accepted.")
        if b"/Encrypt" in data:
            raise FileRejected("encrypted_pdf", "Password-protected PDFs are not accepted.")
    return CheckedFile(data, actual, safe_name(filename), hashlib.sha256(data).hexdigest(), len(data))
