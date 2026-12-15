"""FastAPI server for the Health Agent. Runs on your own computer only."""

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

import agent
import db
import health
import rag

load_dotenv(Path(__file__).parent / ".env")


@asynccontextmanager
async def lifespan(_):
    db.init()
    yield


app = FastAPI(title="Health Agent", lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatIn(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=21)


class MedicineIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    dose: str = Field(min_length=1, max_length=60)
    purpose: str = Field(default="", max_length=60)
    instructions: str = Field(default="", max_length=80)
    times: list[str] = Field(min_length=1, max_length=6)


class TakenIn(BaseModel):
    medicine_id: int
    time: str


class BookingIn(BaseModel):
    hospital_id: str
    date: str
    slot: str


class RagAskIn(BaseModel):
    user: str
    question: str = Field(min_length=1, max_length=1000)


class RagDocumentIn(BaseModel):
    user: str
    title: str = Field(min_length=1, max_length=120)
    filename: str = Field(max_length=200)
    content: str = Field(max_length=7_000_000)  # base64, about 5 MB
    patient: str | None = None
    level: str | None = None


def checked(function, *args):
    """Turn a rule violation into a readable 400 error."""
    try:
        return function(*args)
    except ValueError as error:
        raise HTTPException(400, str(error))


@app.get("/")
def home():
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/api/state")
def state():
    return {"today": health.today(), "medicines": health.active_medicines(), "report": health.weekly_report(),
            "bookings": health.bookings(), "ai": agent.llm_ready()}


@app.post("/api/chat")
def chat(body: ChatIn):
    messages = [m.model_dump() for m in body.messages]
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    if not messages or messages[-1]["role"] != "user":
        raise HTTPException(400, "The last message must be from the user.")
    return agent.chat(messages)


@app.post("/api/emergency")
def emergency():
    return agent.emergency()


@app.post("/api/taken")
def taken(body: TakenIn):
    return checked(health.mark_taken, body.medicine_id, body.time)


@app.post("/api/medicines")
def add_medicine(body: MedicineIn):
    checked(health.add_medicine, body.name.strip(), body.dose.strip(), body.purpose.strip(), body.instructions.strip(), body.times)
    return {"ok": True}


@app.delete("/api/medicines/{medicine_id}")
def stop_medicine(medicine_id: int):
    health.stop_medicine(medicine_id)
    return {"ok": True}


@app.post("/api/readings")
def readings(body: dict[str, float]):
    return checked(health.log_vitals, body)


@app.get("/api/hospitals")
def hospitals(budget: int | None = None, speciality: str | None = None):
    return health.find_hospitals(budget, speciality or None)


@app.post("/api/bookings")
def book(body: BookingIn):
    return checked(health.book, body.hospital_id, body.date, body.slot)


@app.delete("/api/bookings/{booking_id}")
def cancel(booking_id: int):
    health.cancel_booking(booking_id)
    return {"ok": True}


@app.get("/api/rag/profile")
def rag_profile(user: str):
    return checked(rag.profile, user)


@app.post("/api/rag/ask")
def rag_ask(body: RagAskIn):
    return checked(rag.ask, body.user, body.question)


@app.post("/api/rag/documents")
def rag_add(body: RagDocumentIn):
    return checked(rag.add_document, body.user, body.title.strip(), body.filename, body.content, body.patient, body.level)


@app.post("/api/reset-demo")
def reset_demo():
    db.reset_demo()
    return {"ok": True}
