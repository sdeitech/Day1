# Clinic & Flower Multi-Intent Agent

A .NET 10 ASP.NET Core demo of an Ollama-powered agent that can use tools to:

- Search a sample clinic doctor list and check appointment slots.
- Book a sample clinic appointment.
- Browse a sample flower catalog and place a demo order.

The project includes a simple browser chat UI, a chat API, and direct read-only endpoints for the sample doctors and flowers. It is a local proof of concept, not a production booking or ordering system.

## Requirements

- .NET 10 SDK
- [Ollama](https://ollama.com/) running locally
- An Ollama model that supports tool calling. The configured default is `gemma4:12b`.

## Run locally

Pull the configured model:

```powershell
ollama pull gemma4:12b
```

Start Ollama in one terminal if it is not already running:

```powershell
ollama serve
```

In another terminal, from the project directory:

```powershell
dotnet restore
dotnet run --urls http://localhost:5080
```

Open <http://localhost:5080> to use the demo UI. It has quick prompts for doctor search, flower browsing, appointment booking, and flower ordering.

Ollama settings are in `appsettings.json`:

- `Ollama:BaseUrl` defaults to `http://localhost:11434`.
- `Ollama:Model` defaults to `gemma4:12b`.
- `Ollama:Temperature` defaults to `0.2`.
- `Ollama:MaxToolRounds` defaults to `5` (the agent clamps this value to 1-10).

Change the settings if Ollama is hosted elsewhere or you want to use another tool-capable model.

## API

### Chat with the agent

```http
POST http://localhost:5080/api/agent/chat
Content-Type: application/json

{"message":"Find a dentist and show available appointment slots for tomorrow"}
```

Other example messages:

```json
{"message":"Book Dr. Meera Shah for Amit tomorrow at 10:30"}
{"message":"Show me flower bouquets under 1000 rupees"}
{"message":"Order 2 red rose bouquets for Priya and deliver to 12 MG Road, Panvel"}
```

The chat endpoint expects a non-empty `message`. It returns an assistant `reply` and a `toolCalls` array containing tools used during that request. If the Ollama HTTP request fails, the API returns HTTP 503.

PowerShell example:

```powershell
$body = @{ message = "Show me flower bouquets under 1000 rupees" } | ConvertTo-Json
Invoke-RestMethod -Method Post `
  -Uri "http://localhost:5080/api/agent/chat" `
  -ContentType "application/json" `
  -Body $body
```

### Other endpoints

- `GET /health` - reports whether the ASP.NET Core app is running; it does not check Ollama connectivity.
- `GET /api/clinic/doctors` - returns the sample doctor list.
- `GET /api/flowers` - returns the sample flower catalog.

## How tool calling works

1. `MainAgent` sends the user message, system instructions, and tool definitions to Ollama's `/api/chat` endpoint.
2. Ollama can return a normal response or request one or more tools, such as `search_doctors`, `get_available_slots`, `book_appointment`, `list_flowers`, or `place_flower_order`.
3. The application dispatches requested tools to its C# tool and service classes.
4. Tool results are sent back to Ollama, which can request more tools or produce the final reply. This loop is limited by `Ollama:MaxToolRounds`.
5. The API returns the final reply and the tool calls made for that request.

Each API request starts a new conversation: chat history is not sent or stored between requests. The browser UI keeps messages visible during the page session, but this does not give the agent access to earlier messages.

## Demo behavior and limitations

- Doctor, appointment slot, and flower catalog data are sample data. The appointment slots are a fixed daily list; there is no real clinic schedule.
- Bookings and flower orders are held in memory and are lost when the app restarts.
- A booking requires a known doctor, patient name, valid non-past date, and an available slot. The agent is instructed to ask for missing details, but the server does not enforce a separate confirmation step.
- Flower orders are demo orders only. There is no separate confirmation, payment, inventory reservation, or delivery integration.
- There is no authentication or authorization, and no persistence, email/SMS, or external clinic integration.
- Use a model with Ollama tool-calling support. Model behavior and tool-call formatting can vary.

Before using this as a real service, add persistent storage, server-enforced confirmation for bookings and orders, concurrency-safe slot reservation, authentication and authorization, and appropriate validation and operational safeguards.
