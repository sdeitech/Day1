# Agentic AI: Study Planner Agent

A beginner project for learning how AI agents work. It needs **no database** and **no API key**.

**Problem statement:** a student has many subjects and deadlines. Instead of filling in a to-do app, they chat with an agent. The agent saves their tasks and builds a realistic, prioritised day-by-day study plan.

The same agent is built two ways, so the frameworks can be compared:

| Folder | Brain (LLM) | Agent framework | Needs |
|---|---|---|---|
| [`study_planner_agent/`](study_planner_agent/) | Claude | **Claude Agent SDK** | Claude Code login |
| [`study_planner_opensource/`](study_planner_opensource/) | Llama 3.2 (open source, local) | **LangGraph** + Ollama, with a **web UI** | Ollama + a model download |

Both use the same 4 tools (`add_task`, `list_tasks`, `complete_task`, `today`) and store data in a plain `tasks.json` file.

Which parts are deterministic, AI and agentic: see [CASE.md](CASE.md).

## Agent concepts covered
- **LLM as the brain:** decides what to do
- **Tools:** Python functions the agent can call
- **Agent loop:** think → call a tool → see the result → repeat → answer
- **System prompt:** the agent's instructions and rules
- **Memory:** the chat history (short-term) and `tasks.json` (long-term)
- **Guardrails:** allowed tools only, and a limit on loop turns

## Quick start (Claude version)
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
claude auth login
```
```powershell
cd study_planner_agent
```
```powershell
python agent.py
```

Example chat:
```
You: I have a DBMS exam on Friday, high priority, about 6 hours
   [tool] today {}
   [tool] add_task {'title': 'DBMS exam prep', 'priority': 'high', 'due': '2026-12-18', 'hours': 6}
Agent: Saved! DBMS exam prep (high, 6h) due Fri 18 Dec.
You: Plan my week
   [tool] list_tasks {}
Agent: Your plan: ...
```

## Quick start (open-source version with web UI)
Install Ollama from https://ollama.com/download, then:
```powershell
ollama pull llama3.2
```
```powershell
pip install -r study_planner_opensource\requirements.txt
```
```powershell
cd study_planner_opensource
```
```powershell
python web.py
```
Open http://127.0.0.1:8000. Details are in [`study_planner_opensource/README.md`](study_planner_opensource/README.md).
