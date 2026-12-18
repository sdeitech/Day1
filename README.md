# Day 1: Interactive Booking Agent (Clinic + Florist)

An AI agent = **LLM (brain) + tools (body)**. It runs **fully locally and free** with Ollama (no API key).

- **Brain:** a local LLM (`qwen2.5:7b` via Ollama) works out what the user wants and decides which tool to call.
- **Body:** Python tools that read and write real data in a SQLite database (`bookings.db`).
- **Runtime environment:** `--app clinic` or `--app florist` tells the agent which business it runs in. This choice sets its instructions and the tools it can use.
- **Interactive:** if details are missing (date, time, name, phone, address and so on), the agent asks for them. It confirms with the user before it books.

## Files
| File | What it does |
|---|---|
| `agent.py` | The agent loop (Ollama): sends the conversation to the LLM, runs the tools it asks for, returns the results, and repeats until it replies |
| `tools.py` | Tool schemas (what the LLM sees) and the functions behind them (what runs), with input validation |
| `server.py` + `static/index.html` | Web page: chat with the agent, see each tool call, and watch bookings appear live from the database |
| `db.py` | Creates and seeds `bookings.db` with 4 doctors, 14 days of slots and 6 florist products |
| `agent_claude.py` | The same agent on the Claude API (optional, needs `ANTHROPIC_API_KEY` and `pip install anthropic`) |

## Tools
| Clinic | Florist |
|---|---|
| `list_doctors` | `list_products` |
| `get_available_slots` | `place_order` (checks and reduces stock) |
| `book_appointment` | `get_order` |
| `get_appointment`, `cancel_appointment` | |

## Safety guards in code (not only in the prompt)
Small local models don't always follow instructions, so `agent.py` enforces these rules in code:
1. **Booking needs a "yes":** when the model tries to book, cancel or order, nothing is written yet. The details are saved and the model asks the user to confirm.
2. **The code does the booking:** after the user says "yes", the code runs the saved action. The model can't claim a booking it never made.
3. **No duplicates:** the same booking or order is never placed twice.
4. **No made-up details:** the tools reject placeholder names, invalid phone numbers, short addresses, past dates, unknown doctors and orders larger than the stock.

## Run
```bash
ollama pull qwen2.5:7b                      # one time, about 4.7 GB
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python agent.py --app clinic
python agent.py --app florist
```
**Web page:**
```bash
python server.py          # open http://127.0.0.1:8765  (use --port 9000 if 8765 is taken)
```
Switch between 🏥 Clinic and 💐 Florist at the top. Click a ⚙ tool chip to see exactly what the
agent sent to the tool and what came back. The right-hand panel shows the doctors or products
and the bookings saved in the database.

Options for the terminal version: `--quiet` hides the `[tool]` trace lines. `--model llama3.1:8b` uses any other Ollama model that supports tool calling.
`llama2` and `llava` **don't** support tool calling, so they won't work.

On CPU only, each reply takes about 1 to 1.5 minutes (the first one is slower while the model loads).
For faster replies, try a smaller model: `ollama pull qwen2.5:3b`, then edit `DEFAULT_MODEL` in `agent.py` (less accurate).

## Example (real run)
```
You: I want to see a dentist tomorrow
You: 3pm works. My name is Ravi Sharma
  [tool] list_doctors({"specialty": "Dentist"})
Agent: We have Dr. Rohan Kapoor available at 3 PM tomorrow...
You: my phone is 9876543210, it's for a toothache
Agent: You're booking Dr. Rohan Kapoor, tomorrow 15:00, toothache. Is this correct?
You: yes, confirm it
  [tool] book_appointment({... "time": "15:00"}) -> {"booking_id": "APT-0001", "status": "confirmed", ...}
Agent: Your appointment with Dr. Rohan Kapoor for tomorrow at 3 PM has been confirmed.
```
