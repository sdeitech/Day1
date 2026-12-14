# Study Planner Agent: open-source version (LangGraph + Ollama)

The same agent as `../study_planner_agent`, but:
- **Brain:** a free open-source model (Llama 3.2) running **on your own computer** through Ollama. No login, no API key, and no internet after the download.
- **Loop:** built explicitly as a **LangGraph** graph, so you can see the loop in the code.

## The graph
```
START ──► [agent] ──tool calls?──► [tools]
             ▲                        │
             └────────────────────────┘   (the loop)
          no tool calls ──► END
```
| LangGraph piece | Meaning |
|---|---|
| `MessagesState` | The **state**: the list of chat messages passed between nodes |
| `agent` node | Asks the model what to do next |
| `tools` node (`ToolNode`) | Runs the Python tools the model asked for |
| `tools_condition` | **Conditional edge**: goes to tools if there are tool calls, otherwise to END |
| `tools → agent` edge | **The loop** |
| `MemorySaver` + `thread_id` | **Memory**: remembers the chat for each conversation |
| `recursion_limit` | Safety limit on the loop (like `max_turns` in the Claude version) |

## How to run (Windows)

**1. Install Ollama** from https://ollama.com/download (Windows installer), then open a new terminal.

**2. Download a model** (once, about 2 GB). It must be able to call tools:
```powershell
ollama pull llama3.2
```
To try a different model, set it before running, for example:
```powershell
$env:OLLAMA_MODEL = "qwen2.5:1.5b"
```

**3. Install the Python packages** (in the project's `.venv`):
```powershell
cd "D:\Preeti\Projects\Agentic Ai"
```
```powershell
.\.venv\Scripts\Activate.ps1
```
```powershell
pip install -r study_planner_opensource\requirements.txt
```

**4. Run it with the web UI:**
```powershell
cd study_planner_opensource
```
```powershell
python web.py
```
Open **http://127.0.0.1:8000** in your browser. You'll see a chat on the left, the agent's tool calls as green steps, and your task list on the right, updating live.

Or run it in the terminal instead:
```powershell
python agent.py
```

The default model is `llama3.2` (3B). In testing it called the tools correctly, while `qwen2.5:1.5b` often skipped them. On a CPU-only computer each reply takes about 20–90 seconds.

Try the same messages as the Claude version:
1. `I have a DBMS exam on Friday, high priority, about 6 hours`
2. `Also an OS assignment due next Monday, 3 hours`
3. `Plan my week`
4. `I finished task 2`

## Claude Agent SDK compared with LangGraph + Ollama
| | Claude version | Open-source version |
|---|---|---|
| Model | Claude (cloud) | Llama 3.2 (your computer) |
| Interface | Terminal | Web UI (`web.py`) or terminal |
| Needs | Claude login | Ollama + a model download |
| Agent loop | Hidden inside the SDK | Drawn as a graph by you |
| Tool definition | `@tool(name, desc, schema)` | `@tool` + docstring + type hints |
| Memory | `ClaudeSDKClient` session | `MemorySaver` checkpointer |
| Quality | Strong tool use and planning | Smaller models make more mistakes |

**Learning point:** the tools and the problem stayed the same. Only the brain and the loop runner changed. That's the core idea behind every agent framework.

**Common issues**
- `Connection refused`: Ollama isn't running. Open the Ollama app, or run `ollama serve`.
- `model not found`: run `ollama pull qwen2.5:3b` first.
- The model answers without calling a tool: small models do this. The system prompt includes a date table and strict tool rules to reduce it.

## Files
| File | What it does |
|---|---|
| `tools.py` | The 4 tools and the `tasks.json` storage |
| `agent.py` | The LangGraph graph, the system prompt, `chat()`, and the terminal chat |
| `web.py` | Small web server (Python standard library only) |
| `ui/index.html` | The chat page |
