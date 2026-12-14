# Study Planner Agent (Claude Agent SDK)

A basic project for learning how AI agents work. It needs **no database** and **no API key**.

## Problem statement
A student has many subjects and deadlines but not much time. Instead of filling in a to-do app, they just **chat**:

> "I have a DBMS exam on Friday and an OS assignment due Monday, plan my week."

The agent saves the tasks, checks today's date, and returns a day-by-day study plan ordered by priority.

## What the agent does
```
You type ─► Claude (the "brain") ─► decides to use a tool? ──yes──► Python tool runs
                ▲                                                        │
                └──────────────── tool result goes back ◄────────────────┘
                (the loop repeats until Claude has a final answer)
```

| Tool | What it does |
|---|---|
| `add_task` | Saves a task (title, priority, due date, hours) to `tasks.json` |
| `list_tasks` | Reads all saved tasks |
| `complete_task` | Marks a task as done |
| `today` | Returns today's date so the agent can reason about deadlines |

The script prints each tool call as `[tool] ...`, so you can see the agent decide and act.

## Agent concepts in this project
| Concept | Where it is |
|---|---|
| **LLM (brain)** | Claude, called through `ClaudeSDKClient` |
| **System prompt / instructions** | `SYSTEM_PROMPT` in `agent.py` |
| **Tools** (the agent's "hands") | `@tool` functions in `tools.py` |
| **Agent loop** (think, act, observe, repeat) | Run by the SDK inside `receive_response()` |
| **Short-term memory** | `ClaudeSDKClient` keeps the conversation across messages |
| **Long-term memory / state** | `tasks.json`, a plain file (no database) |
| **Guardrails** | `tools=[]` (built-in tools off), `allowed_tools`, `max_turns` |

## How to run it (Windows)
You need Python 3.10+ and Claude Code installed and **logged in**. The Agent SDK uses your Claude Code login, so you don't need an API key.

```powershell
cd "D:\Preeti\Projects\Agentic Ai"
```
```powershell
python -m venv .venv
```
```powershell
.\.venv\Scripts\Activate.ps1
```
```powershell
pip install -r study_planner_agent\requirements.txt
```
```powershell
cd study_planner_agent
```
```powershell
python agent.py
```

Then try these messages, one at a time:
1. `I have a DBMS exam on Friday, high priority, about 6 hours of study`
2. `Also an OS assignment due next Monday, 3 hours`
3. `Plan my week`
4. `I finished the OS assignment`
5. `What's left?`

Type `exit` to quit. To start over, delete `tasks.json`.

## Same idea in the other frameworks
Every framework from the list follows the same pattern: **model + instructions + tools + loop**.

| Framework | "Agent" | "Tool" |
|---|---|---|
| Claude Agent SDK (this project) | `ClaudeSDKClient(options)` | `@tool` + `create_sdk_mcp_server` |
| OpenAI Agents SDK | `Agent(name, instructions, tools)` + `Runner.run` | `@function_tool` |
| Google ADK (adk.dev) | `Agent(model, instruction, tools)` | a plain Python function |
| Microsoft Agent Framework | `ChatAgent(instructions, tools)` | a plain function / `AIFunction` |
| Strands Agents | `Agent(tools=[...])` | `@tool` |
| LangChain / LangGraph | `create_react_agent(model, tools)` / a graph of nodes | `@tool` |

Next step for learning: rebuild these 4 tools in one of the other frameworks and compare.
