# Medicine Image Agent

A small healthcare AI agent. Upload a photo of a **medicine strip, bottle, label or doctor's prescription**
and it tells you:

- Medicine name and strength
- What it is used for
- Dose each time (e.g. 1 tablet / 5 ml)
- How many times a day, and when (before/after food)
- For how many days
- Total quantity needed for the course
- Warnings and side effects

> This tool gives general information only. It is not medical advice. Always confirm with a doctor or pharmacist.

## How it works

1. The web page sends the image to `POST /api/analyze` (FastAPI).
2. `analyzer.py` sends the image to a vision LLM with a healthcare system prompt.
3. The model returns JSON that matches a fixed schema (structured output).
4. The page shows one card per medicine with dose, timing, quantity and warnings.

If no API key / model is set, the app runs in **demo mode** and returns sample output, so the UI can be shown offline.

## Project structure

```
medicine-image-agent/
├── app.py            # FastAPI server + upload validation
├── analyzer.py       # Prompt, JSON schema and LLM call
├── static/index.html # Upload UI
├── requirements.txt
└── .env.example
```

## Run locally

```bash
cd medicine-image-agent
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # add ANTHROPIC_API_KEY and MODEL_ID
uvicorn app:app --reload
```

Open http://127.0.0.1:8000 and upload an image.

## API

```bash
curl -F "file=@strip.jpg" http://127.0.0.1:8000/api/analyze
```
