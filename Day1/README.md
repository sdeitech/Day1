# Smart Agent

An open-source (MIT) personal AI agent that runs on your own computer. Tell it what you want in plain words, even vaguely, and it works out what you mean before acting:

> **you ›** book me a hotel if the temperature drops below 25
>
> **agent ›** Happy to set that up. Two things decide this:
> 1. *Where* should I watch the temperature? Your home city, or a trip destination like Manali?
> 2. Which dates, how many people, and what budget per night?

Once it has the details, it saves the task with all of them (exact place, dates, guests, budget). A background watcher keeps checking. When the condition comes true, the agent wakes up, finds real hotel options and brings you the booking page, after asking your approval.

It works with **Google Gemini** (has a free tier), **OpenAI** or **Claude**. You only need a key for one of them.

---

## Contents

1. [What you need](#1-what-you-need)
2. [Download the code](#2-download-the-code)
3. [Install](#3-install)
4. [Add your API key](#4-add-your-api-key)
5. [Run it](#5-run-it)
6. [Things to try](#6-things-to-try)
7. [All settings (.env)](#7-all-settings-env)
8. [Troubleshooting](#8-troubleshooting)
9. [How it works](#9-how-it-works)
10. [Limits](#10-limits)

---

## 1. What you need

- **Node.js 20.12 or newer.** Check with `node -v`. Download it from [nodejs.org](https://nodejs.org) (pick the LTS version) if needed.
- **Git**, to download the code. Download it from [git-scm.com](https://git-scm.com).
- **An API key** for one AI provider. Gemini is the easiest place to start because it is free. See [step 4](#4-add-your-api-key).

## 2. Download the code

The agent is on the `ayushnighot` branch:

```bash
git clone -b ayushnighot https://github.com/sdeitech/Day1.git
cd Day1/Day1   # repo folder, then the Day1 project inside it
```

## 3. Install

In the project folder (the one with `package.json`), run:

```bash
npm install
```

This downloads the libraries for the agent and the web app (it installs `client/` too). You only do it once.

## 4. Add your API key

Keys go in a file named **`.env`** in the main project folder, next to `package.json`, **not** inside `server/` or `client/`. Don't put keys in any `.ts` file.

```
Day1/
├── .env            ← your keys go here (you create this file)
├── .env.example    ← template showing every setting
├── package.json
├── README.md
├── server/
└── client/
```

### Step 4a: create the `.env` file

Create a new empty file named exactly `.env` (with the dot, no `.txt` at the end). In VS Code: right-click the project folder → **New File** → type `.env`.

### Step 4b: paste the lines for your AI

Pick **one** of the options below and paste its lines into `.env`. Then replace the placeholder text with your real key.

**Option A: Google Gemini (free, recommended to start)**

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey), sign in with Google and click **Create API key**.
2. Put this in `.env`:
   ```
   LLM_PROVIDER=gemini
   GEMINI_API_KEY=paste-your-gemini-key-here
   ```
   Gemini keys usually start with `AIza`.

**Option B: OpenAI**

1. Go to [platform.openai.com/api-keys](https://platform.openai.com/api-keys) and create a key.
2. Add credit under **Settings → Billing**. The API needs prepaid credit; a ChatGPT Plus subscription does **not** cover it.
3. Put this in `.env`:
   ```
   LLM_PROVIDER=openai
   OPENAI_API_KEY=paste-your-openai-key-here
   ```
   OpenAI keys start with `sk-`.

**Option C: Claude (Anthropic)**

1. Go to [console.anthropic.com](https://console.anthropic.com), create a key and add credit.
2. Put this in `.env`:
   ```
   LLM_PROVIDER=anthropic
   ANTHROPIC_API_KEY=paste-your-claude-key-here
   ```
   Claude keys start with `sk-ant-`.

### Rules for the `.env` file

- Write it exactly as `NAME=value`: no quotes, no spaces around `=`.
- Save the file (Ctrl+S) after editing.
- You can keep keys for several providers in the same file. `LLM_PROVIDER` decides which one is used. To switch later, change only that line.
- **Never share or commit `.env`.** It is already listed in `.gitignore`, so git won't upload it.

A complete example with all three keys:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=AIzaSy...your-key...
OPENAI_API_KEY=sk-proj-...your-key...
ANTHROPIC_API_KEY=sk-ant-...your-key...
```

## 5. Run it

In the project folder, run:

```bash
npm start
```

This builds the web app and starts it. Your browser opens **http://localhost:3000** by itself; if it doesn't, open that address. The first start takes about half a minute while the app is built.

Keep that terminal open while you use the agent; press **Ctrl+C** in it to stop. The background watcher, which checks your "if X then Y" tasks, runs inside it, so you don't need a second terminal.

### The screen

- **Chat**: type a request and press Enter. While the agent works you see each step live ("Checking the weather in Shimla", "Searching the web for …") with a timer.
- **Questions**: when it needs a detail, a card appears with a box to type your answer. The timer pauses while it waits for you.
- **Approvals**: before it acts for you (opening a booking page, creating a watch) you get **Approve** / **Decline** buttons.
- **Sidebar**: **Watches** (your conditional tasks, with Cancel), **Approvals** (actions background tasks prepared while you were away), **Memory** (what it knows about you, with delete), **Activity** (everything it did).
- **New chat** starts a fresh conversation; memory and watches are kept. The sun/moon button switches light and dark theme.

### Other ways to run it

| Command | What it does |
|---|---|
| `npm start` | Build the web app and run everything (normal use) |
| `npm run serve` | Run without rebuilding the web app (faster, if you didn't change `client/`) |

If the app is accidentally started twice, only one copy checks your watches, so nothing fires twice.

To use another port, add `UI_PORT=3001` to `.env`. To stop the browser opening by itself, add `UI_OPEN=false`.

## 6. Things to try

- `what's the weather in Shimla right now?`
- `find 2 well-rated hotels on Mall Road, Shimla`
- `book me a hotel if the temperature drops below 25` *(it asks where, when and the budget)*
- `if it's going to rain tomorrow in Mumbai, remind me to carry an umbrella`
- `my home city is Pune and I usually travel with my wife` *(it remembers this)*

## 7. All settings (.env)

Only the key for your chosen AI is required. Everything else is optional.

| Setting | What it does | Default |
|---|---|---|
| `LLM_PROVIDER` | Which AI to use: `gemini`, `openai` or `anthropic` | The provider whose key is set, if only one is; otherwise `anthropic` |
| `GEMINI_API_KEY` | Your Gemini key | – |
| `GEMINI_MODEL` | Gemini model name | `gemini-flash-latest` |
| `OPENAI_API_KEY` | Your OpenAI key | – |
| `OPENAI_MODEL` | OpenAI model name | `gpt-5.5` |
| `OPENAI_REASONING_EFFORT` | `low`, `medium` or `high`. Set `none-sent` for models that don't reason step by step | `medium` |
| `ANTHROPIC_API_KEY` | Your Claude key | – |
| `ANTHROPIC_MODEL` | Claude model name | `claude-opus-5-5` |
| `NTFY_TOPIC` | Sends notifications to your phone. Install the [ntfy](https://ntfy.sh) app, subscribe to a long random topic name and put that name here | Notifications only in the terminal |
| `WATCHER_TICK_SECONDS` | How often the watcher wakes up to check due watches | `60` |
| `UI_PORT` | Port of the web app | `3000` |
| `UI_OPEN` | `false` = don't open the browser on start | opens it |
| `UI_WATCHER` | `false` = the web app doesn't run the watcher | runs it |

`.env.example` has all of these with comments.

## 8. Troubleshooting

| You see | What to do |
|---|---|
| `node` or `npm` is not recognized | Install Node.js from [nodejs.org](https://nodejs.org), then close and reopen the terminal. |
| A message saying the API key is missing | `.env` isn't in the main folder, isn't named exactly `.env`, or isn't saved. Check [step 4](#4-add-your-api-key). |
| "Invalid API key" or a 401 / 400 error | The key was copied wrongly. Copy it again, with no quotes or spaces. |
| OpenAI: "out of credit" / `insufficient_quota` | Your OpenAI account has no API credit. Add some under **Settings → Billing** at platform.openai.com. |
| Gemini: free-tier limit reached (429) | Google limits free requests per minute and per day. Wait a minute, or try again tomorrow. |
| Gemini: "high demand" / 503 | Google's servers are busy. The agent retries automatically; if it still fails, try again a bit later. |
| Gemini: "model not found" (404) | Set `GEMINI_MODEL` in `.env` to a model your key can use, e.g. `gemini-flash-latest`. |
| A watch never runs | The app (`npm start`) must be running. The sidebar shows "Watcher on" when it is. |
| "Port 3000 is already in use" | The app is probably already running: open http://localhost:3000. Or set `UI_PORT=3001` in `.env`. |
| The page says the web UI hasn't been built | Run `npm start` (not `npm run serve`), which builds it first. |
| The weather is for the wrong town | Some names exist in several states. Include the state, e.g. "Manali, Himachal Pradesh, India". |

## 9. How it works

```
 you ─► browser (Angular, client/) ─► server/main.ts /api
                                          │
                                          ▼
                                      agent.ts ─► agent-gemini.ts | agent-openai.ts | agent-claude.ts
                                          │        (AI + tools loop; tools/execute.ts checks input
                                          │         and asks your approval for sensitive tools)
                                          ├─ ask_user / remember / forget
                                          ├─ get_weather (Open-Meteo, free, no key)
                                          ├─ web search (Google / OpenAI / Claude search)
                                          ├─ create_watch / list_watches / cancel_watch ──► data/watches.json
                                          └─ send_notification / open_in_browser
                                                                    ▲
 watch-loop.ts (inside main.ts) ── every minute: check due watches ┘
     condition true? ─► new agent run with "[WATCH TRIGGERED]" + the saved context
                        sensitive actions ─► data/approvals.json (Approvals panel)
```

Weather conditions are checked by plain code, so they cost no AI usage until they fire. Free-form conditions ("if the flight price drops below ₹4000") use a short AI + web search check.

Everything the agent stores is plain JSON in the `data/` folder, which is created on first run and never committed. Delete a file there to reset that part.

### Project structure

The project has two parts: the **agent backend** (`server/`, Node + TypeScript) and the **web app** (`client/`, Angular 18).

```
AgenticAI/
├── .env                      your keys (never committed)
├── package.json              npm start / build / cli / watcher
├── server/                   agent backend (Node)
│   ├── main.ts               entry point: web server for the Angular app and the /api it calls
│   ├── watch-loop.ts         background watcher (checks watches, runs inside main.ts)
│   ├── agent.ts              picks the AI provider from .env
│   ├── agent-gemini.ts / agent-openai.ts / agent-claude.ts   one file per AI provider
│   ├── prompt.ts             instructions that make the agent ask the right questions
│   ├── conditions.ts         checks whether a watch's condition is true
│   ├── errors.ts             friendly error messages
│   ├── config.ts             reads .env
│   ├── store.ts              memory, watches, approvals in data/
│   └── tools/                one file per ability (weather, memory, watches, notifications, browser)
└── client/                   web app (Angular 18, standalone components)
    ├── proxy.conf.json       dev server sends /api to the backend
    └── src/
        ├── environments/     environment.ts (dev) / environment.prod.ts (build)
        └── app/
            ├── app.config.ts       providers: router, HttpClient + interceptor, NgRx store, Toastr
            ├── app.routes.ts       lazy-loaded pages
            ├── app.component.ts    shell: sidebar + routed page
            ├── assets/scss/        theme variables, shared styles, Markdown, toasts
            ├── common/
            │   ├── models/         API and chat types
            │   ├── service/        agent-api, chat-stream (live events), chat, agent-state (polling), theme, layout, storage
            │   ├── interceptors/   api-error (toasts for failed calls)
            │   ├── directives/     autosize textarea, external links
            │   ├── utils/          markdown, time, tool labels, icons
            │   ├── icon/           <app-icon>
            │   ├── header/         top bar with live status
            │   └── sidebar/        sidebar + panels (watches, approvals, memory, activity)
            ├── pages/chat/         chat page: welcome, agent-message, ask-card, confirm-card, composer
            └── state-store/        NgRx: actions, reducer, selectors for the sidebar data
```

### Working on the web app

For live reload while you change files in `client/`, use two terminals:

```bash
npm run dev:api     # terminal 1: the agent backend on :3000
npm run dev:ui      # terminal 2: Angular dev server on http://localhost:4200 (reloads on save)
```

### Adding abilities

Each tool is one small file in `server/tools/`: a name, a description, a zod schema for its input, and a `run` function. Add an `approval` function if it acts on your behalf. Then register it in `server/tools/index.ts`; it works with all three AI providers. Ideas: a hotel or flight booking API, email, Google Calendar, Telegram.

Check your changes compile with:

```bash
npm run typecheck   # backend
npm run build       # web app
```

## 10. Limits

- **It does not pay for anything.** It finds the option and opens the booking page or sends you the link; you complete the payment. Fully automatic booking needs a booking-API tool added.
- **Watches only run while the app is running.** To keep it always on, run it on a computer that stays awake, or as a Windows Task Scheduler task.
- **Free Gemini has daily limits.** One request can use several AI calls, because the agent searches and works in steps.
- **Reading a full web page is Claude-only.** With Gemini and OpenAI, the agent relies on search results.

## License

MIT. See [LICENSE](LICENSE).
