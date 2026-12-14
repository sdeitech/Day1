"""Background reconciliation worker.

Bookings whose provider outcome is unknown (`confirming` / `needs_attention`)
are resolved by asking the provider about the approval's Idempotency-Key -
never by retrying the create call, which could double-book.
"""
from __future__ import annotations

import logging
import signal
import time
from types import FrameType

from app.config import get_settings
from app.db import SessionLocal
from app.logging_config import configure_logging
from app.services.booking_service import reconcile_pending

logger = logging.getLogger("worker")
_running = True


def _stop(signum: int, frame: FrameType | None) -> None:
    global _running
    logger.info("Received signal %s, shutting down worker", signum)
    _running = False


def run_once() -> dict:
    db = SessionLocal()
    try:
        result = reconcile_pending(db)
        if result["checked"]:
            logger.info(
                "Reconciliation pass: checked=%s resolved=%s pending=%s",
                result["checked"], result["resolved"], result["still_pending"],
            )
        return result
    except Exception:  # noqa: BLE001 - the worker must survive a bad pass
        logger.exception("Reconciliation pass failed")
        db.rollback()
        return {"checked": 0, "resolved": 0, "still_pending": 0, "details": []}
    finally:
        db.close()


def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    logger.info("Reconciliation worker started (interval=%ss)", settings.worker_interval_seconds)
    while _running:
        run_once()
        for _ in range(settings.worker_interval_seconds):
            if not _running:
                break
            time.sleep(1)
    logger.info("Worker stopped")


if __name__ == "__main__":
    main()
