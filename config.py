import os
from datetime import datetime
from pathlib import Path

from dotenv import load_dotenv
from langchain_google_genai import ChatGoogleGenerativeAI

# Load GOOGLE_API_KEY from the project's .env file (works from any working directory).
# Variables already set in the real environment take precedence over the file.
load_dotenv(Path(__file__).resolve().parent / ".env")

MODEL = "gemini-3.5-flash"  # change if Google renames the model
# Lower thinking = much lower latency; plenty for routing and slot/order booking.
THINKING_LEVEL = os.getenv("GEMINI_THINKING_LEVEL", "low")  # minimal | low | medium | high

def get_llm(temperature: float = 0):
    if not os.getenv("GOOGLE_API_KEY"):
        raise RuntimeError(
            "GOOGLE_API_KEY is missing. Copy .env.example to .env and put your key in it "
            "(get one at Google AI Studio).")
    return ChatGoogleGenerativeAI(model=MODEL, temperature=temperature,
                                  thinking_level=THINKING_LEVEL)

def today() -> str:
    return datetime.now().strftime("%Y-%m-%d")
