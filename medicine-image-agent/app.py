"""FastAPI server for the Medicine Image Agent."""

from pathlib import Path

import anthropic
from dotenv import load_dotenv

load_dotenv()

from fastapi import FastAPI, File, HTTPException, UploadFile  # noqa: E402
from fastapi.responses import FileResponse  # noqa: E402

from analyzer import analyze_image  # noqa: E402

ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
MAX_SIZE = 5 * 1024 * 1024  # 5 MB

app = FastAPI(title="Medicine Image Agent")
STATIC_DIR = Path(__file__).parent / "static"


@app.get("/")
def home():
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/analyze")
async def analyze(file: UploadFile = File(...)):
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(400, "Please upload a JPG, PNG, WEBP or GIF image.")

    data = await file.read()
    if len(data) > MAX_SIZE:
        raise HTTPException(400, "Image is too large (max 5 MB).")

    try:
        return analyze_image(data, file.content_type)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except anthropic.AuthenticationError:
        raise HTTPException(500, "Invalid API key. Check your .env file.")
    except anthropic.RateLimitError:
        raise HTTPException(429, "Too many requests. Please wait and try again.")
    except anthropic.APIStatusError as e:
        raise HTTPException(502, f"AI service error: {e.message}")
    except anthropic.APIConnectionError:
        raise HTTPException(503, "Could not reach the AI service.")
