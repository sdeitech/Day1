# Booking Agent (Console App)

A Python console booking agent supporting two contexts (with SQLite persistence):
1. **Clinic Appointment** — check available slots, book, list, and cancel appointments.
2. **Flower Shop** — browse flower inventory, place, list, and cancel orders.
3. **All Services** — auto-routes between both contexts.

## Setup

1. Install Python 3.10+ and create a virtual environment:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

2. Set your Gemini API key:
   ```powershell
   $env:GEMINI_API_KEY="your-api-key"
   ```

## Run the Console App

```powershell
python agent.py
```

## Run Unit Tests

Tests use Python's built-in `unittest` module (no extra packages required):

```powershell
python -m unittest discover -s tests -v
```
