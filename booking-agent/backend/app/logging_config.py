"""Structured-ish logging setup.

Sensitive values (tokens, API keys, payment tokens) are never passed to the
logger by application code; this module additionally scrubs anything that looks
like an Anthropic key from formatted messages as a defence in depth.
"""
import logging
import re
import sys

_SECRET_RE = re.compile(r"(sk-ant-[A-Za-z0-9_\-]{6,})")


class SecretScrubbingFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        msg = super().format(record)
        return _SECRET_RE.sub("sk-ant-***REDACTED***", msg)


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        SecretScrubbingFormatter(
            fmt="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%S",
        )
    )
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(getattr(logging, level.upper(), logging.INFO))
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
