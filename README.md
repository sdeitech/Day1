# Booking Agent: Clinic appointments + Florist orders

An **interactive agent** built from the session's formula:

> **LLM (brain: understands intent & context) + Tools (body: reach real data & take actions) = Agent**

Claude is the intelligence layer. The tools in `src/tools/` are the code *we* write to reach the
"back-end systems" (a JSON-file DB standing in for the clinic software / florist ERP).
When a request is missing information (doctor, date, time, phone, address…), the agent **asks for it**
before it books.

## Features
- **Runtime environment switch**: `Clinic`, `Florist`, or `Auto-detect`. The agent must know where it runs.
  In Auto mode it gets both toolsets and works out whether "book"/"order" means a doctor or flowers, and asks when it can't tell.
- **Clinic tools**: `list_doctors`, `check_availability`, `book_appointment`, `find_appointments`, `cancel_appointment`
- **Florist tools**: `list_products`, `quote_order`, `place_order`, `find_orders`, `cancel_order`
- Validation in the tools (past dates, taken slots, stock, phone format). Errors go back to the model so it can recover or ask the user.
- Confirms before every booking, order or cancellation.
- **UI**: chat with suggestion chips, an expandable *"Agent used N tool calls"* trace on each reply (inputs and outputs),
  a tool-usage sidebar, and a **live back-end panel** showing appointments, orders and catalog as the agent changes them.

## Run
Requires **Node.js 18+**.

```bash
npm install
cp .env.example .env        # put your ANTHROPIC_API_KEY in .env  (or run: ant auth login)
npm start                   # http://localhost:3000
```

### Demo mode (no API key needed)
If no `ANTHROPIC_API_KEY` is set, the app starts in **offline demo mode** (the header shows "Demo mode (offline)").
A rule-based stand-in for Claude (`src/demoAgent.js`) handles the suggested prompts and similar phrasing. It asks for
missing details, confirms before acting, and calls the **same tools**, so the tool trace and live back-end panel work as normal.
Add a key to `.env` and restart to use Claude. Set `DEMO_MODE=1` to force demo mode, or `DEMO_MODE=0` to disable it (e.g. with `ant auth login`).

## Project layout
```
src/
  server.js          Express API + static UI
  agent.js           Agent loop: Claude ⇄ tools until it answers the user
  store.js           JSON "database" (data/db.json, seeded on first run)
  tools/clinic.js    Clinic tools (schema + implementation)
  tools/florist.js   Florist tools
public/              Chat UI (index.html, styles.css, app.js)
```

## How the loop works (`src/agent.js`)
1. Send the conversation, the system prompt for the runtime environment, and the tool schemas to Claude.
2. If Claude replies with `tool_use`, run those tools and send back `tool_result` blocks (with `is_error` on failure).
3. Repeat until Claude replies with plain text: either a question for missing info, or the confirmation.

Model: `claude-opus-5-5` (override with `CLAUDE_MODEL`). Server-side refusal fallback is enabled (`fallbacks: "default"`).

## Try it
- Clinic: *"I need to see a dentist this week"*. It lists dentists, checks slots, then asks for name, phone and reason.
- Florist: *"Send red roses to my mom on Friday"*. It quotes the price, then asks for the address, phone and card message.
- Auto: *"Book something for tomorrow"*. It asks whether you mean a doctor appointment or a flower order.
