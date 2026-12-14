from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.agent import ConciergeAgent
from app.database import init_db
from app.tools import list_all_dashboard_data, list_services, search_catalog

app = FastAPI(
    title="Day 1 - ConciergeAI Multi-Business Assistant",
    description="Conversational AI Concierge for Wellness Appointments & Florist Orders using Gemini function calling + SQLite.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
STATIC_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

init_db()
agent = ConciergeAgent()


class ChatRequest(BaseModel):
    session_id: str = Field(default="default", min_length=1)
    message: str = Field(..., min_length=1)


@app.get("/")
def serve_ui():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/chat")
def chat(payload: ChatRequest):
    return agent.chat(session_id=payload.session_id, message=payload.message)


@app.get("/api/dashboard")
def dashboard():
    data = list_all_dashboard_data()
    return {
        "appointments": data["appointments"],
        "orders": data["orders"],
        "services": list_services()["services"],
        "catalog": search_catalog()["items"],
    }

