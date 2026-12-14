"""FastAPI application entry point.

TEST SYSTEM: every provider, price and payment in this service is simulated.
"""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.config import get_settings
from app.db import SessionLocal
from app.logging_config import configure_logging
from app.routers import auth, bookings, chat, health, testtools
from app.schemas import ErrorOut
from app.services.errors import BookingError
from app.services.seed import seed_catalogue

settings = get_settings()
configure_logging(settings.log_level)
logger = logging.getLogger(__name__)

DESCRIPTION = """
Multi-Domain Booking Agent - **TEST SYSTEM**.

A conversational agent for two booking domains: **flower delivery** and
**doctor appointments**. Every provider is a mock labelled *TEST PROVIDER*;
nothing is really booked, delivered or charged, and only fake payment tokens
are ever stored.

Booking safety rules enforced by this API:

* a booking is created only in `pending_confirmation`; it is placed solely by
  `POST /api/bookings/{id}/confirm`, which the Confirm button calls,
* typing "yes" or "confirm" in chat never books anything,
* the Confirm call must carry the card's SHA-256 confirmation hash and an
  `Idempotency-Key` header,
* a booking becomes `confirmed` only after the provider record is read back and
  verified; otherwise it becomes `needs_attention` and is reconciled.

The doctor flow is administrative scheduling only and never gives medical advice.
"""

app = FastAPI(
    title="Multi-Domain Booking Agent (TEST SYSTEM)",
    description=DESCRIPTION,
    version=health.VERSION,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(BookingError)
async def booking_error_handler(request: Request, exc: BookingError) -> JSONResponse:
    """Render domain errors as a stable, structured payload."""
    return JSONResponse(
        status_code=exc.status_code,
        content=ErrorOut(
            error=exc.message, code=exc.code, detail=None, data=exc.data or None
        ).model_dump(mode="json"),
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=ErrorOut(
            error="Request validation failed",
            code="validation_error",
            data={"errors": [
                {"loc": [str(p) for p in e.get("loc", [])], "msg": e.get("msg")}
                for e in exc.errors()
            ]},
        ).model_dump(mode="json"),
    )


@app.exception_handler(SQLAlchemyError)
async def db_error_handler(request: Request, exc: SQLAlchemyError) -> JSONResponse:
    # The exception text can carry query fragments, so it is logged, not returned.
    logger.exception("Database error on %s %s", request.method, request.url.path)
    return JSONResponse(
        status_code=503,
        content=ErrorOut(error="Database unavailable", code="database_error").model_dump(mode="json"),
    )


app.include_router(health.router)
app.include_router(auth.router)
app.include_router(chat.router)
app.include_router(bookings.router)
app.include_router(bookings.catalogue)
app.include_router(testtools.router)


@app.on_event("startup")
def on_startup() -> None:
    logger.info("Starting %s (TEST SYSTEM - all providers are mocks)", settings.app_name)
    db = SessionLocal()
    try:
        seed_catalogue(db)
    except Exception:  # noqa: BLE001 - migrations may not have run yet in dev
        logger.warning("Catalogue seed skipped; run migrations first", exc_info=False)
        db.rollback()
    finally:
        db.close()


@app.get("/", tags=["health"], summary="Service banner")
def root() -> dict[str, object]:
    return {
        "service": settings.app_name,
        "test_system": True,
        "provider": "TEST PROVIDER (mock)",
        "docs": "/docs",
        "health": "/healthz",
    }
