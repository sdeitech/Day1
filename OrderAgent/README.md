# Order Agent: an agentic AI for orders (.NET 9 + Claude)

This is a web app where store staff chat with an AI agent about orders, in English, Hindi or Hinglish. The
agent can search products, check stock, track orders, place orders and cancel them.
**Before it places or cancels anything, an approval card appears in the chat.** The change happens only
after you click **Approve**.

The app has three parts:
- **Chat:** shows the agent's replies, each tool it used (click "Used N tools" to see the details), and the
  approval cards.
- **Side panel:** live lists of orders and products. New or changed orders are highlighted.
- **Backend:** ASP.NET Core with controllers. The UI and the API run from the same `dotnet run`.

## Run it

No API key or internet needed. Run:

```powershell
dotnet run --project src\OrderAgent.Web
```

You can also double-click `run.cmd`. Then open **http://localhost:5110**.

### Two agent modes (`appsettings.json` → `Agent:Mode`)

| Mode | What it is | Needs |
|---|---|---|
| `local` (default) | Built-in agent. It understands short English, Hindi and Hinglish order requests by keywords, asks for missing details one at a time, and asks for approval before placing or cancelling. | Nothing |
| `claude` | Claude AI agent. It understands free-form language much better. | A Claude API key: `dotnet user-secrets set "Anthropic:ApiKey" "<key>"` |
| `auto` | Uses Claude if a key is set, otherwise the built-in agent. | Optional |

Both modes use the same tools, approval flow and UI.

## Try these

- `Saare products aur unka stock dikhao`
- `CUST-1 ke liye 2 Mechanical Keyboard order karo, address 12 MG Road, Indore`: shows an approval card, then click Approve
- `mujhe do keyboard chahiye`: the agent asks for the customer, then the address
- `ORD-1000 kahan hai?`
- `CUST-2 ke orders dikhao`
- `ORD-1001 cancel kar do`: shows an approval card
- `CUST-3 ko ek USB-C hub chahiye, address Noida`: it's out of stock, so the agent suggests alternatives

## Project layout

```
OrderAgent.sln
run.cmd                         double-click to start
src/OrderAgent.Web/
  Program.cs                    DI, middleware, static UI, controllers
  appsettings.json              Agent settings (model, effort, limits)
  Controllers/
    AgentController.cs          /api/agent/info, /chat, /conversations/{id}/approvals
    OrdersController.cs         /api/orders (plain REST, no AI)
    ProductsController.cs       /api/products
  Agent/
    LocalOrderAgentService.cs   built-in agent (default, no key)
    OrderAgentService.cs        Claude agent loop: Claude <-> tools, pause for approval
    OrderTools.cs               tool schemas + execution
    AgentPrompt.cs              system prompt
    Conversation.cs             conversation state + in-memory store
    AgentOptions.cs             config binding
  Data/OrderStore.cs            IOrderStore + thread-safe in-memory store (demo data)
  Models/                       entities and DTOs
  Infrastructure/               error -> ProblemDetails mapping, credential check
  wwwroot/                      the UI: index.html, css/app.css, js/app.js (no build step)
tests/OrderAgent.Tests/         xUnit: store, agent flow (fake Claude server), HTTP + UI
```

## How the agent works

1. You send a message to `POST /api/agent/chat`.
2. `OrderAgentService` sends the conversation to Claude (`claude-opus-5-5`) along with 5 tools:
   `search_products`, `get_order`, `list_orders`, `create_order` and `cancel_order`.
3. The read tools run immediately, and Claude keeps going until it has an answer.
4. When Claude calls `create_order` or `cancel_order`:
   - The app first checks the request against stock and order status. A bad request goes straight back to
     Claude.
   - A valid request is held, and the response comes back with `status: "awaiting_approval"` plus a summary.
     The UI shows this as the approval card.
5. Your click sends a request to `POST /api/agent/conversations/{id}/approvals`. The action runs only if you
   approved it. Claude is then told the result and writes the confirmation.

## Settings (`appsettings.json` → `Agent`)

| Key | Default | Meaning |
|---|---|---|
| `Model` | `claude-opus-5-5` | Claude model |
| `Effort` | `medium` | `low` … `max`: more effort means more thinking and higher cost |
| `MaxStepsPerTurn` | `15` | Maximum Claude calls for one message |
| `MaxTokens` | `16000` | Output cap per call |
| `ConversationTtlMinutes` | `60` | Idle chats expire after this |

Requests turn on Claude's server-side refusal fallback (`fallbacks: "default"`). If the safety check declines
a request, the API retries it on the recommended fallback model.

## Tests

```powershell
dotnet test
```

The agent-flow tests use `FakeClaude`, a scripted HTTP handler. They exercise the real SDK and the full
approve, reject and retry loop without network access or an API key.

## Before production

- **Database:** implement `IOrderStore` with EF Core and register it in `Program.cs`. Data is in memory today
  and resets on restart.
- **Conversations:** chats are in memory, so this works on one server only. Use Redis or SQL to run several
  instances.
- **Authentication:** add login. Make sure only staff can approve, and that customers can't see other
  customers' orders.
