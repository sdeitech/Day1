"""Web chat for the agent.  Run:  .venv/bin/uvicorn server:app --port 8000
Then open http://localhost:8000
"""

from pathlib import Path

from claude_agent_sdk import ClaudeSDKError
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from agent.graph import AgentError, ask, build_graph

app = FastAPI(title="General agent")
graph = build_graph()
PAGE = Path(__file__).parent / "web" / "index.html"


class ChatIn(BaseModel):
    thread_id: str
    message: str


@app.get("/")
def index() -> FileResponse:
    return FileResponse(PAGE)


@app.post("/api/chat")
async def chat(body: ChatIn) -> dict:
    try:
        return await ask(graph, body.thread_id, body.message)
    except (AgentError, ClaudeSDKError) as e:
        msg = str(e)
        if "authenticat" in msg.lower() or "login" in msg.lower():
            msg = ("Claude Code isn't signed in on this computer. Run `claude auth login` "
                   f"(the Claude Code CLI), then try again. Details: {msg}")
        raise HTTPException(502, msg)
