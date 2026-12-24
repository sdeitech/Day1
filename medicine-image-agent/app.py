"""FastAPI server for the Medicine Image Agent and the document extraction service."""

import json
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from ai.config import build_gateway  # noqa: E402
from ai.gateway import OutputRejected  # noqa: E402
from analyzer import AnalysisFailed, analyze_image_async  # noqa: E402
from extraction import files  # noqa: E402
from extraction.gate import Store  # noqa: E402
from extraction.observability import new_id  # noqa: E402
from extraction.service import ExtractionService, TypeUnknown  # noqa: E402

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
MAX_SIZE = 5 * 1024 * 1024  # 5 MB
STATIC_DIR = Path(__file__).parent / "static"
LEGACY_ERRORS = {  # same status codes and messages as before the gateway
    "auth": (500, "Invalid API key. Check your .env file."),
    "rate_limited": (429, "Too many requests. Please wait and try again."),
    "timeout": (503, "Could not reach the AI service."),
    "refused": (422, "The model declined to analyze this image."),
    "invalid_output": (422, "The response was cut off or not readable. Please try again."),
}


def tokens() -> dict[str, str]:
    """API_TOKENS="token1:uploader,token2:reviewer". Tokens come from the environment, never from code."""
    pairs = (item.split(":", 1) for item in os.getenv("API_TOKENS", "").split(",") if ":" in item)
    return {token.strip(): role.strip() for token, role in pairs if token.strip()}


def role(authorization: str | None = Header(default=None)) -> str:
    known = tokens()
    if not known:
        return "open"  # local demo without tokens: uploads allowed, reviews closed
    token = (authorization or "").removeprefix("Bearer ").strip()
    if not token and os.getenv("OPEN_UPLOADS") == "on":
        return "open"  # demo setting: uploads without a token, reviews still need the reviewer token
    if token not in known:
        raise HTTPException(401, "A valid token is required.")
    return known[token]


def reviewer(who: str = Depends(role)) -> str:
    if who != "reviewer":
        raise HTTPException(403, "Only a reviewer can do this. Set API_TOKENS with a reviewer token.")
    return who


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.gateway = build_gateway()
    app.state.store = Store(os.getenv("EXTRACTION_DB", Path(__file__).parent / "data" / "extraction.db"))
    app.state.service = ExtractionService(app.state.gateway, app.state.store)
    yield
    for provider in app.state.gateway.providers.values():
        client = getattr(provider, "client", None)
        if client is not None and not client.is_closed:
            await client.aclose()
            break  # one shared client


app = FastAPI(title="Medicine Image Agent", lifespan=lifespan)


@app.middleware("http")
async def correlation(request: Request, call_next):
    request.state.correlation_id = new_id(request.headers.get("x-correlation-id"))
    response = await call_next(request)
    response.headers["X-Correlation-ID"] = request.state.correlation_id
    return response


@app.get("/")
def home():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/documents")
def documents_page():
    return FileResponse(STATIC_DIR / "documents.html")


@app.post("/api/analyze")
async def analyze(request: Request, file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Please upload a JPG, PNG, WEBP or GIF image.")

    data = await file.read()
    if len(data) > MAX_SIZE:
        raise HTTPException(400, "Image is too large (max 5 MB).")
    if files.sniff(data) not in ALLOWED_TYPES:
        raise HTTPException(400, "Please upload a JPG, PNG, WEBP or GIF image.")

    try:
        return await analyze_image_async(request.app.state.gateway, data, file.content_type, request.state.correlation_id)
    except AnalysisFailed as failure:
        status, message = LEGACY_ERRORS.get(failure.kind, (502, f"AI service error: {failure}"))
        raise HTTPException(status, message)


@app.post("/api/extract")
async def extract(request: Request, file: UploadFile = File(...), document_type: str | None = Form(default=None), who: str = Depends(role)):
    data = await file.read(files.MAX_DOCUMENT + 1)
    try:
        result = await request.app.state.service.extract(data, file.content_type, file.filename, document_type or None, request.state.correlation_id)
    except files.FileRejected as error:
        raise HTTPException(400, {"error_code": error.code, "message": error.message, "correlation_id": request.state.correlation_id})
    except TypeUnknown as error:
        raise HTTPException(422, {"error_code": "type_unknown", "message": str(error), "correlation_id": request.state.correlation_id})
    status = {"failed": 503}.get(result["status"], 200)
    return JSONResponse(result, status_code=status)


@app.get("/api/executions/{correlation_id}")
def execution(correlation_id: str, request: Request, who: str = Depends(reviewer)):
    record = request.app.state.store.execution(correlation_id)
    if record is None:
        raise HTTPException(404, "No execution with this correlation ID.")
    return record


@app.get("/api/review")
def review_queue(request: Request, who: str = Depends(reviewer)):
    return request.app.state.store.reviews()


class Decision(BaseModel):
    approve: bool
    corrections: dict | None = None
    note: str = ""
    reviewer_name: str = "reviewer"


@app.post("/api/review/{review_id}")
def review_decision(review_id: int, decision: Decision, request: Request, who: str = Depends(reviewer)):
    try:
        return request.app.state.service.decide_review(review_id, decision.approve, decision.reviewer_name[:60], decision.corrections, decision.note[:500])
    except KeyError:
        raise HTTPException(404, "No such review.")
    except OutputRejected as error:
        raise HTTPException(422, {"error_code": error.code, "message": error.message, "details": error.details})
    except ValueError as error:
        raise HTTPException(409, str(error))


SAMPLES = Path(__file__).parent / "samples"


def sample_list() -> dict:
    if os.getenv("SHOW_SAMPLES", "on") == "off" or not (SAMPLES / "expected.json").exists():
        return {}
    return json.loads((SAMPLES / "expected.json").read_text())


@app.get("/api/samples")
def samples():
    """Synthetic demo documents and the result each one should give. Turn off with SHOW_SAMPLES=off."""
    return [{"name": name, "expected": result, "kind": "pdf" if name.endswith(".pdf") else "image"} for name, result in sample_list().items()]


@app.get("/samples/{name}")
def sample_file(name: str):
    if name not in sample_list():  # only the listed sample files, never anything else in the folder
        raise HTTPException(404, "No such sample.")
    return FileResponse(SAMPLES / name)


@app.get("/api/providers")
def providers(request: Request):
    """Which providers are configured and in which order; never their keys."""
    gateway = request.app.state.gateway
    return {"configured": gateway.available(), "default_order": gateway.routing.order(""), "per_task": gateway.routing.per_task,
            "max_attempts": gateway.retry.max_attempts}
