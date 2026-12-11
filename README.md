# AI UI/UX Review Agent

A working agentic UI/UX review prototype built with Angular, Express,
Playwright, and Google's official `@google/genai` JavaScript SDK.

## Architecture

- **Frontend:** Angular 22 standalone application with Bootstrap 5 and SCSS
- **Backend:** Express 5 with TypeScript
- **LLM:** Google Gemini free-tier API with actual function calling
- **Browser automation:** Playwright Chromium
- **Streaming:** Server-Sent Events from `POST /api/agent/analyze`

The repository originally contained only a README and `@google/adk`.
The application was added without replacing existing tracked application code.

## Agent flow

1. Angular sends a public website URL to Express.
2. Express validates the URL and opens an SSE activity stream.
3. Gemini receives the available agent tools and decides which tool to call.
4. Express executes the selected Playwright or analysis tool.
5. Tool results return to Gemini.
6. Gemini decides whether another tool is needed.
7. Gemini generates the final structured UI/UX report.
8. Angular displays the report and recommendations.

The backend enforces `AGENT_MAX_TOOL_CALLS` to prevent unbounded execution.

## Setup

### 1. Install dependencies

```bash
npm install
npm install --prefix frontend
```

### 2. Install Playwright Chromium

```bash
npx playwright install chromium
```

On a fresh Linux host:

```bash
npx playwright install-deps chromium
```

### 3. Configure Gemini

Copy the example configuration:

```bash
cp .env.example .env
```

Set the backend environment variables:

```dotenv
LLM_PROVIDER=gemini
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-3.5-flash-lite
```

Create a key in Google AI Studio:

https://aistudio.google.com/app/apikey

The key is backend-only and must never be added to Angular code or committed
to Git. The project uses the Gemini API free tier and does not automatically
fall back to a paid provider.

Model availability and free-tier quotas can change. `GEMINI_MODEL` is
configured in `.env` so the model can be changed without editing source code.
The example uses `gemini-3.5-flash-lite`, an eligible free-tier model when available
for the API key's project.

### 4. Run development

```bash
npm run dev
```

- Frontend: `http://localhost:4200`
- Backend: `http://localhost:3000`

### 5. Build and run production

```bash
npm run build
npm start
```

## Environment variables

- `LLM_PROVIDER` - must be `gemini`
- `GEMINI_API_KEY` - backend-only Gemini API key
- `GEMINI_MODEL` - Gemini model name
- `GEMINI_MAX_RETRIES` - transient Gemini request attempts, default `3`
- `GEMINI_RETRY_BASE_MS` - initial retry delay in milliseconds, default `1000`
- `PORT` - backend port, default `3000`
- `AGENT_MAX_TOOL_CALLS` - tool-call limit, default `8`

## Security

- Only public HTTP/HTTPS URLs are accepted.
- Credentials in URLs are rejected.
- Localhost, private IP ranges, link-local addresses, cloud metadata hosts,
  and private DNS results are blocked.
- Browser redirects and subresources are revalidated.
- API keys remain in backend environment variables.
- No API key is included in Angular bundles.

## Error handling

The backend reports clear provider errors for:

- missing or invalid Gemini API keys
- Gemini free-tier quota exhaustion
- rate limits
- unavailable models
- network failures
- invalid Gemini responses
- tool execution failures

The application never substitutes fake recommendations when Gemini fails.
