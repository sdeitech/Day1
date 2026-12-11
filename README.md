# Day 1: Your First AI Agent

A small, beginner-friendly project in three steps. Each step adds **one** new idea.

| Step | File | What you learn |
|------|------|----------------|
| 1 | `step1_hello_llm.py` | An LLM is just an API: text in, text out |
| 2 | `step2_chatbot.py` | "Memory" means re-sending the conversation history |
| 3 | `step3_agent.py` | **Agent = LLM + tools + loop.** The model decides which function to call, and your code runs it |

---

## Setup (Windows, PowerShell)

```powershell
cd D:\sukhdev\work\Day1

# 1. Create and activate a virtual environment (like node_modules, but for Python)
python -m venv .venv
.\.venv\Scripts\Activate.ps1
#    If you see an "execution policy" error, run this once:
#    Set-ExecutionPolicy -Scope CurrentUser RemoteSigned

# 2. Install dependencies (like `npm install`)
pip install -r requirements.txt

# 3. Add your API key
copy .env.example .env
#    then open .env and paste your real key

# 4. Run each step
python step1_hello_llm.py
python step2_chatbot.py
python step3_agent.py
```

> Never commit `.env`. It's already in `.gitignore`.

---

## No API key yet? Use mock mode and the tests

**1. Run the agent offline.** If `.env` has no real key (or still has the placeholder), Step 3 automatically uses a
fake rule-based "LLM" from `mock_llm.py`. You can also force it:

```powershell
python step3_agent.py --mock
```

The fake isn't smart: it only understands math, date/time and notes. But it returns responses in the same
shape as the real API, so the agent loop, the tools and the guardrails all run for real.

**2. Run the automated tests** (no key, no cost, under a second):

```powershell
python -m pytest -v
```

| Test file | What it checks |
|---|---|
| `tests/test_tools.py` | Each tool works, and the calculator refuses to run code |
| `tests/test_guardrails.py` | Injection blocked, PII and secrets masked, limits enforced |
| `tests/test_agent_loop.py` | Tool calls, multiple tools, refusals, the infinite-loop stop, and redaction, using a fake client |

> Steps 1 and 2 have no mock mode. They need a real key.

---

## Guardrails (`guardrails.py`)

Never trust an LLM blindly. Guardrails are plain code that check things at three points:

| Checkpoint | What's checked |
|---|---|
| **Input** (`check_input`) | Empty or too-long messages, prompt-injection phrases ("ignore previous instructions"), masking of emails, card numbers and API keys before they reach the model |
| **Tools** (`check_tool_call`) | Only allow-listed tools; limits on expression and note length; huge exponents blocked; notes containing passwords or keys refused |
| **Output** (`check_output`) | Secrets and personal data masked before the answer is shown |
| **Loop** (`MAX_STEPS`) | Stops a confused agent after 10 steps so it can't loop and spend money forever |

The system prompt also asks the model to follow these rules, but prompt rules are only a request.
The code is what actually enforces them.

---

## Python for JS/TS developers (just enough)

| JavaScript | Python |
|---|---|
| `const x = 5` | `x = 5` |
| `[1, 2, 3]` | `[1, 2, 3]` (a *list*) |
| `{ name: "a" }` | `{"name": "a"}` (a *dict*) |
| `function f(a) { }` | `def f(a):` (indentation replaces `{}`) |
| `` `Hi ${name}` `` | `f"Hi {name}"` |
| `try / catch` | `try / except` |
| `package.json` | `requirements.txt` |
| `npm install` | `pip install` |

---

## Key ideas

- **LLM (Large Language Model):** a model that predicts text. You call it over an HTTP API.
- **Prompt:** the text you send. The **system prompt** sets the model's role and rules.
- **Tokens:** pieces of words. You pay per token, for both input and output.
- **Stateless:** the API remembers nothing. You send the full history on every call (Step 2).
- **Tool / function calling:** you describe your functions with JSON Schema. The model replies "call `calculator` with `{expression: '2+2'}`", and **your code** runs it.
- **Agent loop:** keep calling the model and running the tools it asks for until it gives a final answer (Step 3).

```
 User ──▶ [ LLM ] ──"use tool X"──▶ [ Your code runs X ]
             ▲                               │
             └─────────── tool result ◀──────┘
           (repeat until the LLM answers in plain text)
```

---

## Exercises (do these after running Step 3)

1. **Watch the loop:** ask *"How many days until 31 December? Save the answer as a note."* and look at the `[step N] tool:` lines. The agent chains several tools on its own.
2. **Add a tool:** write a `get_weather(city)` function that returns fake data, add it to `TOOL_FUNCTIONS` and `TOOLS`, and ask about the weather.
3. **Break it on purpose:** ask the calculator to divide by zero. The error is sent back to the model, and it should handle it gracefully.
4. **Change the personality:** edit the `system` prompt and see how the behaviour changes.

---

## What's next in the bootcamp (rough path)

1. **Week 1:** LLM APIs, prompting, tool calling (you are here)
2. **Week 2:** RAG (letting the agent search *your* documents), embeddings, vector DBs
3. **Week 3:** Frameworks and protocols such as MCP (Model Context Protocol), multi-agent setups, the Claude Agent SDK
4. **Week 4:** Evaluation, guardrails, cost control, deploying an agent as an API (your full-stack skills matter a lot here)

Docs: https://platform.claude.com/docs
