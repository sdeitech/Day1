# General-Purpose AI Agent (Node.js + Google Gemini free tier)

A terminal AI agent with memory of the conversation and these tools:

| Tool | What it does |
|---|---|
| `web_search`, `fetch_url` | search the web and read pages |
| `read_file`, `list_files` | look at local files |
| `write_file`, `run_command` | change files / run shell commands (**asks you to confirm each time**) |
| `calculator`, `get_time` | math and current time |
| `remember`, `recall` | facts kept across sessions in `memory.json` |

No `npm install` needed (Node 14+).

## Setup

1. Get a free key at https://aistudio.google.com/apikey
2. Create a file named `.env` in this folder (it is git-ignored):

```
GEMINI_API_KEY=your-key-here
```

3. Run:

```powershell
cd ollama-agent
node agent.js
```

Optional env vars: `GEMINI_MODEL` (default `gemini-2.5-flash`); `BASE_URL` + `API_KEY` + `MODEL` for any
OpenAI-compatible API (Groq, OpenRouter, ...).

## Try it

- `search the web for the latest Node.js LTS version`
- `summarize https://example.com`
- `list files here and tell me what this project does`
- `create notes.txt with a todo list for today`
- `remember that my favorite language is Python`
- `reset` clears the conversation, `exit` quits
