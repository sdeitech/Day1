<div align="center">

# 🤖 Booking Agent

**One AI agent. Many businesses. Connected through MCP.**

Book a doctor and send flowers in the same chat. The agent works out which business you need,
checks real availability, asks you to confirm, and then makes the booking.

![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Python_SDK_2.x-6E56CF)
![Streamlit](https://img.shields.io/badge/UI-Streamlit-FF4B4B?logo=streamlit&logoColor=white)
![LLM](https://img.shields.io/badge/LLM-Groq_%7C_Ollama_%7C_Gemini-F55036)
![Cost](https://img.shields.io/badge/Cost-Free-2EA44F)

[Quick start](#-quick-start) · [See it work](#-see-it-work) · [How it works](#-how-it-works) · [Add a business](#-add-your-own-business) · [Troubleshooting](#-troubleshooting)

<img src="docs/screenshot.png" alt="Booking Agent chat window, with the clinic and florist MCP servers listed in the sidebar" width="850">

</div>

---

## 🚀 Quick start

You need **Python 3.10 or newer** and a **free Groq API key**. The commands below are for Windows PowerShell, run from this folder.

### 1. Install

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 2. Add your API key

> [!IMPORTANT]
> **This project does not come with an API key. You need to add your own.** It is free.

1. Sign in at **[console.groq.com](https://console.groq.com)**, open **API Keys**, and create a key.
2. Make your own settings file:
   ```powershell
   copy .env.example .env
   ```
3. Open `.env` and paste your key after the `=` sign:
   ```ini
   GROQ_API_KEY=paste_your_key_here
   ```

The key must go in `.env`, not `.env.example`. Keep `.env` private and never upload it to GitHub.

### 3. Start

```powershell
.\.venv\Scripts\python.exe -m streamlit run app.py
```

Open **http://localhost:8501** and say hello. The app starts the clinic and florist servers for you.

To stop it, press `Ctrl + C` in the terminal.

<details>
<summary><b>macOS / Linux commands</b></summary>

The project was built and tested on Windows. These are the equivalent commands:

```bash
python3 -m venv .venv
./.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env        # then add your GROQ_API_KEY
./.venv/bin/python -m streamlit run app.py
```

</details>

<details>
<summary><b>Use a different model, or run without a key</b></summary>

| Provider | What to do | Good to know |
|---|---|---|
| **Groq** (recommended) | Set `GROQ_API_KEY` | Replies usually take 1–3 seconds |
| **Ollama** | Install [Ollama](https://ollama.com), run `ollama pull llama3.2`, leave `GROQ_API_KEY` empty | No key, and runs on your own computer. On a CPU it took about a minute per reply, and the small model gets dates wrong |
| **Gemini** | Set `GEMINI_API_KEY` and `LLM_PROVIDER=gemini` | Supported in the code, not tested yet |

Set `LLM_MODEL` in `.env` to choose a specific model. Restart the app after any change to `.env`.

</details>

---

## 💬 See it work

Shortened from a real run on Friday, 11 December 2026. The 🔧 lines are the tool calls the agent chose to make.

> **You:** Red roses for my mom Sita, 12 MG Road Bangalore, next Monday morning, my phone 9876543210, card: Love you Maa
>
> 🔧 `flowers › search_flowers` &nbsp; 🔧 `flowers › check_delivery`
>
> **Agent:** Here's the order summary: Red Rose Bouquet (12 roses), ₹899 + ₹99 delivery, Monday morning…
>
> **You:** yes
>
> 🔧 `flowers › place_order`
>
> **Agent:** All set! Your order **ORD-0001** has been confirmed.
>
> **You:** Also I have a skin rash, book the skin doctor next Tuesday at 2pm, name Ravi, same phone
>
> 🔧 `clinic › list_doctors` &nbsp; 🔧 `clinic › check_availability`
>
> **Agent:** Dr. Priya Nair (Dermatologist), Tuesday 14:00, ₹700. Shall I go ahead and book this appointment?
>
> **You:** yes go ahead
>
> 🔧 `clinic › book_appointment`
>
> **Agent:** Your appointment is confirmed! **APT-0001**

It moved from the florist to the clinic by itself, and it remembered the phone number.

### Try it yourself

| Say this | What to watch for |
|---|---|
| *I have a toothache, who should I see?* | It picks the right specialist |
| *Book the dentist on Sunday at 10am* | The dentist is off on Sundays, so the clinic won't allow it |
| *Send a pink carnation basket tomorrow* | It's out of stock on purpose, so the agent should suggest something else |
| *Cancel APT-0001* | It looks after existing bookings too |
| *Book a dentist for Ravi (9876543210) next Monday 10am, and send red roses to Sita at 12 MG Road the same morning* | Two businesses in one message |

Keep **Show agent steps** switched on to see every tool call with its inputs and result.

---

## 🧠 How it works

```mermaid
flowchart TD
    U(["👤 You"]) <--> UI["💬 Chat UI<br/>app.py"]
    UI <--> A["🤖 Agent loop<br/>agent.py"]
    A <--> L["🧠 LLM<br/>Groq, Ollama or Gemini"]
    A <--> H["🔌 MCP host<br/>mcp_host.py"]
    H <-->|MCP| C["🏥 Clinic server<br/>5 tools"]
    H <-->|MCP| F["💐 Florist server<br/>5 tools"]
    C --- CD[("clinic.json")]
    F --- FD[("flowers.json")]
```

**MCP (Model Context Protocol)** is a standard way for AI apps to connect to tools. Here, each business is a separate
MCP server that owns its data and its rules. The agent knows nothing about doctors or flowers until it connects and asks
each server what it can do.

### The agent loop

A chatbot only answers. An agent **acts, looks at the result, and decides what to do next**:

```mermaid
sequenceDiagram
    actor You
    participant Agent
    participant LLM
    participant Clinic as Clinic server
    You->>Agent: Book a dentist next Monday at 10
    Agent->>LLM: Conversation + list of tools
    LLM-->>Agent: Call clinic__check_availability
    Agent->>Clinic: check_availability (MCP)
    Clinic-->>Agent: 10:00 is free
    Agent->>LLM: Here is the result
    LLM-->>Agent: Show a summary and ask to confirm
    Agent-->>You: Shall I book it?
```

The loop is the `chat()` method in [`agent.py`](agent.py). Start reading there.

### Design choices worth noticing

- **The server enforces the rules, not the AI.** While testing with a small model, it tried to book the dentist on a Sunday. The clinic server refused, so nothing wrong was saved.
- **Errors are useful.** A refusal such as *"Dr. Rahul Mehta does not work on Sunday. Works on: Mon, Wed, Fri, Sat"* goes back to the LLM, so it can correct itself.
- **Tool names can't clash.** Each one starts with its server's name: `clinic__book_appointment`, `flowers__place_order`.
- **It handles free-tier limits.** If the main Groq model is rate limited, the agent switches to a second one.

### MCP ideas, and where to find them

| Idea | In this project | File |
|---|---|---|
| **Host and client** | Starts the servers, finds their tools, calls them | [`mcp_host.py`](mcp_host.py) |
| **Server** | One per business | [`servers/`](servers/) |
| **Tool** | An action the LLM can choose, like `book_appointment` | `@mcp.tool()` |
| **Resource** | Data for the app to read: the bookings in the sidebar | `@mcp.resource()` |
| **Instructions** | How the agent should behave for that business | `MCPServer(instructions=...)` |

---

## ➕ Add your own business

You can add a salon, a restaurant or a hotel **without changing the agent**.

**1.** Create `servers/salon_server.py`:

```python
import json

from mcp.server.mcpserver import MCPServer

from common import Store, ToolError, parse_date

mcp = MCPServer(
    name="Glow Salon",
    instructions="You book salon visits. Show a summary and ask the customer to confirm before booking.",
)
db = Store("salon", id_prefix="SAL")
PRICES_INR = {"haircut": 400, "facial": 900}


@mcp.tool()
def list_services() -> dict:
    """List the salon's services and prices."""
    return {"prices_inr": PRICES_INR}


@mcp.tool()
def book_visit(service: str, date: str, customer_name: str) -> dict:
    """Book a salon visit. Only call this after the customer confirmed. Date is YYYY-MM-DD."""
    if service.lower() not in PRICES_INR:
        raise ToolError(f"Unknown service. Choose from: {', '.join(PRICES_INR)}")
    day = parse_date(date)
    return db.add({"service": service.lower(), "date": day.isoformat(), "customer_name": customer_name})


@mcp.resource("bookings://all", mime_type="application/json")
def all_visits() -> str:
    return json.dumps(db.find())


if __name__ == "__main__":
    mcp.run()
```

**2.** Add it inside `"mcpServers"` in [`mcp_servers.json`](mcp_servers.json):

```json
"salon": {
  "command": "python",
  "args": ["servers/salon_server.py"],
  "ui": { "icon": "💇", "summary": "book a haircut or a facial" }
}
```

**3.** Restart the app. The salon appears in the sidebar and the agent can use it.

> [!TIP]
> Don't use `print()` inside a server. MCP sends its messages through standard output, so a stray print can break the connection.

---

## 📁 Project structure

```
├── app.py                  Chat UI
├── agent.py                The agent loop (start here)
├── llm.py                  Chooses the LLM, with a fallback model
├── mcp_host.py             Connects to the MCP servers
├── mcp_servers.json        Which servers to start
├── servers/
│   ├── clinic_server.py    🏥 Doctors, time slots, appointments
│   ├── flowers_server.py   💐 Catalogue, stock, deliveries
│   └── common.py           Shared storage and date helpers
├── data/                   Bookings, created on the first booking
├── .env.example            Settings template: copy it to .env
└── v1_direct_tools/        The earlier version without MCP, for comparison
```

Compare `v1_direct_tools/agent.py` with `agent.py` to see what MCP changes: the loop stays the same, and only the place the tools come from is different.

---

## 🛠 Troubleshooting

| Problem | Fix |
|---|---|
| The sidebar says `ollama`, not `groq` | The key wasn't found. Check that it's in `.env` (not `.env.example`), then restart the app |
| "The LLM call failed … Is Ollama running?" | There's no Groq key, so the app is trying Ollama. Add your key, or install and start Ollama |
| "Free-tier limit reached or bad API key" | Wait a minute and try again. If it keeps happening, check your key |
| Replies suddenly take about 20 seconds | You've reached Groq's per-minute limit. Wait a minute |
| The terminal asks for an email on first start | That's Streamlit. Press Enter to skip |
| Port 8501 is already in use | Add `--server.port 8502` to the start command |
| You want to clear all bookings | Stop the app and delete the `data` folder |

---

<div align="center">

**A learning project for an agentic AI session.**<br>
The clinic, the florist, the doctors and the prices are all made up, and no real bookings are made.

</div>
