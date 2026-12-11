"""FastAPI application (stateless API process)."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.routes import router
from app.core.agent import init_runtime
from app.db import close_pool, open_pool
from app.observability.logging import setup_logging


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    await open_pool()
    init_runtime(with_graph=False)  # the API never runs the graph; the worker does
    yield
    await close_pool()


app = FastAPI(title="Multi-Domain Booking Agent", version="0.1.0-mvp", lifespan=lifespan)
app.include_router(router)


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "ERROR", "detail": str(exc.detail)}
    return JSONResponse({"status": exc.status_code, **detail}, status_code=exc.status_code)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    return JSONResponse({"status": 422, "code": "INVALID_INPUT", "detail": "Invalid request.",
                         "errors": [{"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()]}, status_code=422)


@app.get("/healthz")
async def healthz() -> dict:
    return {"ok": True}
