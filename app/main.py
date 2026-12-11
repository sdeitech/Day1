from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver

from app.agents.orchestrator import build_orchestrator
from app.schemas.chat import ChatRequest, ChatResponse

STATIC_DIR = Path(__file__).resolve().parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with AsyncSqliteSaver.from_conn_string("booking_conversations.db") as checkpointer:
        app.state.orchestrator = build_orchestrator(checkpointer=checkpointer)
        yield


app = FastAPI(
    title="Multi Role Booking Agent",
    version="1.0.0",
    lifespan=lifespan,
)


@app.get("/")
async def home():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/health")
async def health():
    return {
        "message": "Multi Role Booking Agent is running"
    }


@app.get("/history/{user_id}")
async def history(user_id: str):
    state = await app.state.orchestrator.aget_state(
        {"configurable": {"thread_id": user_id}}
    )
    raw_messages = state.values.get("messages", [])
    messages = []
    for msg in raw_messages:
        if isinstance(msg, HumanMessage) and msg.content:
            messages.append({"role": "user", "content": str(msg.content)})
        elif isinstance(msg, AIMessage) and msg.content:
            messages.append({"role": "assistant", "content": str(msg.content)})
    return {"user_id": user_id, "messages": messages}


@app.post("/chat", response_model=ChatResponse)
async def chat(request: ChatRequest):
    try:
        result = await app.state.orchestrator.ainvoke(
            {"messages": [("user", request.message)]},
            config={"configurable": {"thread_id": request.user_id}},
        )

        return ChatResponse(
            user_id=request.user_id,
            response=str(result["messages"][-1].content),
        )

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=str(e),
        )
