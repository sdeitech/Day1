# Yatra AI — Smart Trip Planner (Angular + .NET)

A simple AI travel agent that suggests the **best destinations for your weather, temperature and budget**,
plus the **best flights and hotels** for each one. Booking is intentionally left out for now: flights and
hotels come from mock providers behind interfaces, so real APIs can be plugged in later without touching
the rest of the app.

```
travel-ai-agent/
├── backend/TravelAgent.Api      ASP.NET Core Web API (.NET 10, no extra NuGet packages)
│   ├── Controllers/             /api/recommendations, /api/agent/chat, /api/flights, /api/hotels, /api/weather, /api/meta
│   ├── Data/DestinationCatalog  25 destinations (India + international) with monthly climate data
│   ├── Models/                  DTOs shared by the API and the agent
│   └── Services/
│       ├── RecommendationEngine   scores destinations (weather 50 + budget 40 + value 10)
│       ├── WeatherService         Open-Meteo live forecast (≤16 days) or climate averages
│       ├── Providers/             IFlightProvider / IHotelProvider + mock implementations
│       └── Agent/                 Claude tool-calling agent (ClaudeClient, AgentTools, TravelAgentService)
└── frontend                     Angular 22 (standalone components, signals)
    └── src/app/
        ├── components/search-panel.ts          form-based "Smart Search"
        ├── components/recommendation-card.ts   destination card with weather, cost, flights, hotels
        ├── components/agent-chat.ts            chat with the AI agent
        └── core/                               API service, models, formatting helpers
```

## How it works

**Smart Search (no AI key needed).** The form posts a `TripRequest` to `POST /api/recommendations`.
For every destination the engine, in parallel:

1. Gets the weather for your dates: a live Open-Meteo forecast if the trip starts within 16 days,
   otherwise the destination's monthly climate averages.
2. Searches outbound and return flights and hotels (mock providers today).
3. Estimates the total cost: cheapest-good-value flights × travellers + the recommended hotel + daily spend.
4. Scores it:
   * **Weather fit (0–50)**: daytime temperature vs your min/max (or the preference's ideal range),
     rain risk, and whether the place matches the trip type (beach / snow / hills).
   * **Budget fit (0–40)**: full marks under 85% of the budget, tapering to 0 at 25% over.
   * **Value (0–10)**: money left over plus hotel quality.

   Beach and Snow trips only consider destinations that actually have beaches or snow. Anything more
   than 50% over budget is dropped.

**Ask the Agent (needs an Anthropic API key).** `POST /api/agent/chat` sends the conversation to Claude
together with four tools: `recommend_destinations`, `get_weather`, `search_flights` and `search_hotels`.
Claude decides which tools to call (for example "snowy place in late Jan from Delhi, ₹80k" becomes
`recommend_destinations` with real dates and `weather=snow`). The backend runs the tools and loops until
Claude writes the final answer. The agent never invents prices: it only uses what the tools return.
When it ran a recommendation, the UI also shows the result cards under the reply.

## Run it

### Prerequisites
* .NET 10 SDK. You can also use .NET 8 or 9: change `<TargetFramework>` in `TravelAgent.Api.csproj`.
* Node.js 22 LTS or newer (needed by Angular 22).

### 1. Backend
```bash
cd backend/TravelAgent.Api
dotnet run                       # http://localhost:5080
```
To turn on the AI chat, add a key from https://console.anthropic.com. Use user-secrets, never appsettings:
```bash
dotnet user-secrets set "Anthropic:ApiKey" "sk-ant-..."
# or: export Anthropic__ApiKey=sk-ant-...   (Windows: setx Anthropic__ApiKey sk-ant-...)
```
The model is set in `appsettings.json` (`Anthropic:Model`, default `claude-sonnet-5-5`).
`TravelAgent.Api.http` has ready-made requests you can run from Visual Studio, Rider or VS Code.

### 2. Frontend
```bash
cd frontend
npm install
npm start                        # http://localhost:4200  (proxies /api → localhost:5080)
```

## API quick reference
| Method | URL | What it does |
|---|---|---|
| GET  | `/api/meta` | Airports, destinations, whether AI is enabled |
| POST | `/api/recommendations` | Ranked destinations with weather, cost, flights, hotels |
| POST | `/api/agent/chat` | `{ messages: [{ role, content }] }` → `{ reply, toolsUsed, recommendations }` |
| GET  | `/api/flights?from=DEL&to=GOI&date=2027-01-20&travelers=2` | One-way flight options |
| GET  | `/api/hotels?destination=GOI&checkIn=…&checkOut=…&guests=2` | Hotel options |
| GET  | `/api/weather?destination=IXL&start=…&end=…` | Trip weather summary |

## Next steps (the integration phase)
1. **Real flights.** Implement `IFlightProvider` with a flight search API, for example Amadeus
   Self-Service Flight Offers Search, Duffel, Skyscanner/Kiwi partner APIs, or Indian B2B consolidators
   such as TBO or TripJack. Then register it in `Program.cs` in place of `MockFlightProvider`.
2. **Real hotels.** Implement `IHotelProvider` with Amadeus Hotel Search, Expedia Rapid, Booking.com Demand,
   Hotelbeds or TBO Hotels.
3. **Booking.** Add `IBookingService` with price re-check, traveller details, payment (Razorpay/Stripe),
   PNR or confirmation storage, and an `/api/bookings` controller. Add a `book_trip` agent tool only with an
   explicit user-confirmation step.
4. **Persistence.** Move `DestinationCatalog` to a database (EF Core + SQL Server/PostgreSQL) and cache
   provider responses.
5. **More smarts.** Visa requirements for Indian passports, festival calendars, and user profiles
   (saved preferences, past trips).

> Prices shown today are **sample estimates** from the mock providers, not live fares.
