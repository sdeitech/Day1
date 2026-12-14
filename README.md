# Universal AI Booking Agent

- Backend: `backend/` (.NET 8, EF Core + SQLite, Swagger) - `cd backend && dotnet run --launch-profile http` -> http://localhost:5080/swagger
- Frontend: `frontend/` (Angular 18, standalone + signals) - `cd frontend && npm install && npx ng serve` -> http://localhost:4200

## LLM configuration (`backend/appsettings.json`, section `Llm`)
- `UseMockLlm: true`  - offline rule-based agent (no key). Set `false` for a real LLM.
- `Provider`: `Anthropic` (default) or `OpenAI` (any OpenAI-compatible endpoint, set `BaseUrl`)
- `ApiKey`: paste your key here, or set the `LLM_API_KEY` environment variable (takes precedence).
- `Model`: e.g. `claude-sonnet-5-5`.

## Sample conversations
Clinic: "Book a dental checkup tomorrow at 10 AM" -> "Anna Smith" -> "yes"
Florist: "Order red roses for delivery on Friday" -> "Maria Garcia, 42 Oak Street, Springfield" -> "Happy Anniversary!" -> "yes"
