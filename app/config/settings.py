import os
from dotenv import load_dotenv
from langchain_groq import ChatGroq

load_dotenv()

GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
SERPAPI_API_KEY = os.getenv("SERPAPI_API_KEY")

if not GROQ_API_KEY:
    raise ValueError("GROQ_API_KEY is missing")

if not GROQ_MODEL:
    raise ValueError("GROQ_MODEL is missing")

if not SERPAPI_API_KEY:
    raise ValueError("SERPAPI_API_KEY is missing")

llm = ChatGroq(
    model=GROQ_MODEL,
    api_key=GROQ_API_KEY,
)
