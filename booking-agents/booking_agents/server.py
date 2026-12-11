"""HTTP API: the single integration point for every channel and business.

Customer channels
  POST /v1/{business}/chat            {"session_id", "message"} -> {"reply"}   (any backend)
  POST /web/{business}/chat           same, for the website widget (/widget.js)
  GET|POST /whatsapp/{business}/webhook   WhatsApp Cloud API, one number per business
  GET|POST /whatsapp/webhook              WhatsApp, several numbers routed by WHATSAPP_NUMBERS

Owner (Authorization: Bearer ADMIN_TOKEN; also open when DEMO_MODE=1 for /setup)
  GET  /v1/{business}/records, PATCH /v1/{business}/records/{id}
  GET  /setup                         wizard: pick where the agent is used, then configure it
  GET  /demo                          demo chat UI (DEMO_MODE=1)
"""
from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import Optional

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse
from pydantic import BaseModel, Field

from . import whatsapp
from .registry import Registry, list_templates, validate_config
from .setup_assistant import SetupAssistant

app = FastAPI(title="Booking Agents")
REGISTRY = Registry()
STATIC = Path(__file__).resolve().parent / "static"
app.add_middleware(CORSMiddleware, allow_origins=os.environ.get("ALLOWED_ORIGINS", "*").split(","),
                   allow_methods=["POST"], allow_headers=["Content-Type"])


class ChatIn(BaseModel):
    session_id: str = Field(..., min_length=1, max_length=200)
    message: str = Field(..., min_length=1, max_length=4000)


class ChatOut(BaseModel):
    reply: str


class ResetIn(BaseModel):
    session_id: str


class StatusIn(BaseModel):
    status: str = Field(..., pattern=r"^[a-z_]{3,30}$")


class DraftIn(BaseModel):
    description: str = Field(..., min_length=3, max_length=6000)
    template_id: Optional[str] = None
    base: Optional[dict] = None


def demo_on() -> bool:
    return os.environ.get("DEMO_MODE") == "1"


def _check(expected: str | None, given: str | None) -> None:
    if expected and not (given and secrets.compare_digest(expected, given)):
        raise HTTPException(401, "unauthorized")


def channel_auth(x_api_key: Optional[str] = Header(None)):
    _check(os.environ.get("CHANNEL_API_KEY"), x_api_key)


def admin_auth(authorization: Optional[str] = Header(None)):
    token = os.environ.get("ADMIN_TOKEN")
    if not token:
        raise HTTPException(403, "set ADMIN_TOKEN to enable owner endpoints")
    _check(token, (authorization or "").removeprefix("Bearer ").strip())


def setup_auth(authorization: Optional[str] = Header(None)):
    if demo_on() and not os.environ.get("ADMIN_TOKEN"):
        return
    admin_auth(authorization)


def demo_only():
    if not demo_on():
        raise HTTPException(404, "demo disabled; set DEMO_MODE=1")


def agents():
    return REGISTRY.agents


def agent_for(business: str):
    a = agents()
    if business not in a:
        raise HTTPException(404, f"unknown business '{business}'. Options: {', '.join(a) or 'none yet, open /setup'}")
    return a[business]


@app.get("/")
def home():
    return RedirectResponse("/demo" if demo_on() and agents() else "/setup")


@app.get("/health")
def health():
    return {"ok": True, "businesses": list(agents())}


# ---- customer channels ---------------------------------------------------------
@app.post("/v1/{business}/chat", response_model=ChatOut, dependencies=[Depends(channel_auth)])
def chat(business: str, body: ChatIn):
    return ChatOut(reply=agent_for(business).chat(body.session_id, body.message))


@app.post("/v1/{business}/reset", dependencies=[Depends(channel_auth)])
def reset(business: str, body: ResetIn):
    agent_for(business).reset(body.session_id)
    return {"ok": True}


@app.get("/widget.js")
def widget_js():
    return FileResponse(STATIC / "widget.js", media_type="application/javascript")


@app.post("/web/{business}/chat", response_model=ChatOut)
def web_chat(business: str, body: ChatIn):
    if not body.session_id.startswith("web:"):
        raise HTTPException(400, "web session ids must start with 'web:'")
    return ChatOut(reply=agent_for(business).chat(body.session_id, body.message))


# ---- WhatsApp Cloud API -------------------------------------------------------
def _wa_routes() -> dict[str, str]:
    pairs = (p.split(":", 1) for p in os.environ.get("WHATSAPP_NUMBERS", "").split(",") if ":" in p)
    return {k.strip(): v.strip() for k, v in pairs}


def _wa_verify(mode: str, token: str, challenge: str) -> str:
    expected = os.environ.get("WHATSAPP_VERIFY_TOKEN")
    if mode == "subscribe" and expected and secrets.compare_digest(token, expected):
        return challenge
    raise HTTPException(403, "verification failed")


async def _wa_receive(request: Request, tasks: BackgroundTasks, fixed: str | None):
    body = await request.body()
    if not whatsapp.verify_signature(body, request.headers.get("x-hub-signature-256")):
        raise HTTPException(401, "bad signature")
    routes, a = _wa_routes(), agents()
    for msg in whatsapp.extract_messages(await request.json()):
        business = fixed or routes.get(msg["phone_number_id"] or "")
        if business in a and whatsapp.is_new(msg["id"]):
            tasks.add_task(whatsapp.handle, a[business], msg)
    return {"ok": True}


@app.get("/whatsapp/webhook", response_class=PlainTextResponse)
def whatsapp_verify_shared(mode: str = Query("", alias="hub.mode"), token: str = Query("", alias="hub.verify_token"),
                           challenge: str = Query("", alias="hub.challenge")):
    return _wa_verify(mode, token, challenge)


@app.post("/whatsapp/webhook")
async def whatsapp_incoming_shared(request: Request, tasks: BackgroundTasks):
    return await _wa_receive(request, tasks, None)


@app.get("/whatsapp/{business}/webhook", response_class=PlainTextResponse)
def whatsapp_verify(business: str, mode: str = Query("", alias="hub.mode"), token: str = Query("", alias="hub.verify_token"),
                    challenge: str = Query("", alias="hub.challenge")):
    agent_for(business)
    return _wa_verify(mode, token, challenge)


@app.post("/whatsapp/{business}/webhook")
async def whatsapp_incoming(business: str, request: Request, tasks: BackgroundTasks):
    agent_for(business)
    return await _wa_receive(request, tasks, business)


# ---- owner endpoints --------------------------------------------------------------
@app.get("/v1/{business}/records", dependencies=[Depends(admin_auth)])
def records(business: str, phone: Optional[str] = None, status: Optional[str] = None):
    a = agent_for(business)
    return {"records": a.store.find_records(a.business.key, phone=phone, status=status)}


@app.patch("/v1/{business}/records/{rid}", dependencies=[Depends(admin_auth)])
def update_record(business: str, rid: str, body: StatusIn):
    a = agent_for(business)
    rec = a.store.update_record(a.business.key, rid, status=body.status)
    if not rec:
        raise HTTPException(404, "not found")
    return rec


# ---- setup wizard --------------------------------------------------------------------
@app.get("/setup")
def setup_page():
    return FileResponse(STATIC / "setup.html", media_type="text/html")


@app.get("/setup/api/state", dependencies=[Depends(setup_auth)])
def setup_state():
    return {"templates": [{k: t[k] for k in ("id", "title", "description", "category", "config")} for t in list_templates()],
            "businesses": [{"key": k, "name": a.business.name, "type": a.business.kind} for k, a in agents().items()],
            "demo": demo_on()}


@app.get("/setup/api/config/{business}", dependencies=[Depends(setup_auth)])
def setup_get(business: str):
    import json
    path = REGISTRY.config_dir / f"{business}.json"
    if not path.exists():
        raise HTTPException(404, "not found")
    return json.loads(path.read_text())


@app.post("/setup/api/draft", dependencies=[Depends(setup_auth)])
def setup_draft(body: DraftIn):
    try:
        return SetupAssistant(REGISTRY.provider).draft(body.description, body.template_id, body.base)
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/setup/api/validate", dependencies=[Depends(setup_auth)])
def setup_validate(cfg: dict):
    try:
        validate_config(cfg)
    except Exception as e:
        raise HTTPException(422, str(e))
    return {"ok": True}


@app.post("/setup/api/save", dependencies=[Depends(setup_auth)])
def setup_save(cfg: dict):
    cfg.pop("template", None)
    try:
        REGISTRY.save(cfg)
    except Exception as e:
        raise HTTPException(422, str(e))
    return {"ok": True, "key": cfg["key"]}


@app.delete("/setup/api/config/{business}", dependencies=[Depends(setup_auth)])
def setup_delete(business: str):
    if not REGISTRY.delete(business):
        raise HTTPException(404, "not found")
    return {"ok": True}


# ---- demo UI ---------------------------------------------------------------------------
@app.get("/demo", dependencies=[Depends(demo_only)])
def demo_page():
    return FileResponse(STATIC / "demo.html", media_type="text/html")


@app.get("/demo/api/businesses", dependencies=[Depends(demo_only)])
def demo_businesses():
    return {"businesses": [{"key": k, "name": a.business.name, "type": a.business.kind, "medical": a.business.medical}
                           for k, a in agents().items()]}


@app.post("/demo/api/{business}/chat", dependencies=[Depends(demo_only)])
def demo_chat(business: str, body: ChatIn):
    return agent_for(business).chat_detailed(body.session_id, body.message)


@app.post("/demo/api/{business}/reset", dependencies=[Depends(demo_only)])
def demo_reset(business: str, body: ResetIn):
    agent_for(business).reset(body.session_id)
    return {"ok": True}


@app.get("/demo/api/{business}/records", dependencies=[Depends(demo_only)])
def demo_records(business: str):
    a = agent_for(business)
    return {"records": a.store.find_records(a.business.key, limit=20)}
