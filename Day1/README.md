# 🤖 Multi-Domain Booking Agent (MVP) – AI-powered CLI

An AI chatbot that runs in the **terminal (CLI)** and handles two types of bookings from **one chat**.
It uses an AI model on **Groq** (default: `openai/gpt-oss-120b`) to understand what the user types in plain language.

## 1. What does this project do?

| Domain | What you can do |
|---|---|
| 🏥 Doctor Appointment | Book, Reschedule, Track, Cancel |
| 🌹 Flower Booking | Order, Change address, Track, Cancel |

The user can type naturally, for example:

- `book a dentist for Ravi tomorrow at 11am`
- `send 12 roses to MG Road, Pune on Friday`
- `move DOC-1001 to 3pm`

The AI picks out every detail it can from the message. The bot then asks only for the details that are still missing.

## 2. How does it work?

```
User message: "book a dentist for Ravi tomorrow at 11am"
     │
     ▼
1. AI (on Groq) understands the message and returns JSON:
   {"domain": "doctor", "action": "book", "name": "Ravi",
    "doctor": "2", "date": "2026-12-16", "time": "11:00"}
     │
     ▼
2. Python checks every value (valid date? not in the past? time 09:00-18:00?)
   and asks the user only for missing or invalid details
     │
     ▼
3. Booking is saved in bookings.json and the details are shown
```

**Why this split?** The AI is good at understanding free text ("tomorrow", "5pm", "tooth pain" → dentist). Normal Python code handles the important parts (validation, booking IDs and saving), so the bot can't make up a booking or an invalid date.

**No API key?** The bot still works. It falls back to simple keyword matching (for example `order flowers`, `cancel FLW-1001`). If the AI call fails (no internet, wrong key), it uses keyword matching for that message.

Other details:
- All bookings are saved in `bookings.json`, so the data stays after you restart the program.
- Booking IDs: `DOC-1001, DOC-1002...` for doctor appointments, and `FLW-1001, FLW-1002...` for flower orders.

## 3. Files

| File | Purpose |
|---|---|
| `booking_agent.py` | The whole chatbot (plain Python, no extra libraries) |
| `bookings.json` | Created automatically on the first booking; all data is saved here |
| `.env` | Your `GROQ_API_KEY` (private, not committed to git) |
| `.gitignore` | Keeps `.env` and `bookings.json` out of git |

Main parts of `booking_agent.py`:

| Function | What it does |
|---|---|
| `ask_ai()` | Sends the message to the Groq API |
| `understand_with_ai()` | Asks the AI to turn the message into JSON |
| `understand_with_keywords()` | Fallback when no API key is set |
| `get_field()` / `valid_*()` | Uses the AI's value if it is valid; otherwise asks the user |
| `doctor_flow()` / `flower_flow()` | Book, reschedule, change address, track, cancel |

## 4. How to run it on your system

**Step 1:** Check that Python 3 is installed:
```bash
python3 --version
```

**Step 2:** Get a Groq API key from https://console.groq.com (skip this step to run without AI).

**Step 3:** Create a file named `.env` in this folder with your key:
```
GROQ_API_KEY=your-key-here
```
The bot reads `.env` automatically. `.env` is listed in `.gitignore`, so the key is never committed to git.

(Optional) Choose a different Groq model. The default is `openai/gpt-oss-120b`:
```
GROQ_MODEL=openai/gpt-oss-20b
```

**Step 4:** Go to the project folder and start the chatbot:
```bash
cd "Agentic Ai Session/Day1/Day1"
python3 booking_agent.py
```

**Step 5:** Start chatting! Type `exit` to quit.

> No `pip install` is needed. The Groq API is called with Python's built-in `urllib`.

## 5. Example chat (AI mode)

```
You: book a dentist for Ravi tomorrow at 11am
   (AI understood: {"domain": "doctor", "action": "book", "name": "Ravi", "doctor": "2", "date": "2026-12-16", "time": "11:00"})
Bot: ✅ Appointment confirmed! Booking ID: DOC-1001

You: send 12 roses to MG Road, Pune
   (AI understood: {"domain": "flower", "action": "book", "flower": "1", "quantity": 12, "address": "MG Road, Pune"})
Bot: What is your name?
You: Anita
Bot: Which date do you want the delivery on? (YYYY-MM-DD)
You: 2026-12-20
Bot: ✅ Flower order confirmed! Booking ID: FLW-1001

You: move DOC-1001 to 3pm on 22 December
Bot: ✅ Appointment rescheduled!

You: where is my order FLW-1001     → shows the booking details
You: cancel DOC-1001                → cancels the booking
You: help                           → shows all commands
You: exit                           → quits the chatbot
```

The `(AI understood: ...)` line shows what the AI pulled out of the message. It helps when you are learning how the agent works.

## 6. Possible improvements (next steps)

- Let the AI also write the bot's replies, so they sound more natural.
- Check doctor slots to prevent double booking.
- Use a database (SQLite) instead of a JSON file.
- Add a web UI (Streamlit / Flask).
