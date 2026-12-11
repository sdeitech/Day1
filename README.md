# BookingAgent (C# / .NET 8)

A generic booking agent. The agent loop is domain-neutral; each domain is an `IBookingProvider`.

## Run
```bash
dotnet user-secrets init
dotnet user-secrets set "Anthropic:ApiKey" "sk-ant-..."
# Agent:Domain in appsettings.json = Healthcare | Flowers
dotnet run
```

## Try it
```bash
curl -X POST http://localhost:5000/chat -H "Content-Type: application/json" -H "X-User-Id: patient-1" \
  -d '{"sessionId":"s1","message":"I need a cardiologist appointment next Monday"}'
```
Keep the same `sessionId` to continue the conversation.

## Add a new domain
1. Implement `IBookingProvider` (prompt, two JSON schemas, and calls to your real API).
2. Register it and add a case in the `Agent:Domain` switch in `Program.cs`.

## Safety built into the code
- User identity comes from the host app, not the model.
- `confirm_booking` is rejected unless the user sent a new message after the summary was shown.
- Booking details are re-validated at confirm time; idempotency key prevents duplicates.
- Every tool call is logged. The loop is capped by `Agent:MaxSteps`.
- `cancel_booking` is guarded by the prompt only; add a prepare/confirm step like booking for stricter control.

## Before production
Replace in-memory stores (sessions, bookings) with Redis/SQL and your real booking API, use JWT auth,
add rate limiting, and review PHI handling and the LLM provider's terms for healthcare data.
