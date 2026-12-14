# India AI Agent (Angular 19 · 100% Frontend)

A 100% browser-only AI Agent built with **Angular 19** (Standalone Components, Signals, `HttpClient`), direct **Gemini REST API** tool calling (`generateContent`), live **Open-Meteo** weather data for India, and browser **`localStorage`** persistence for appointments and chat history.

## Project Structure

- `src/environments/environment.ts` — Gemini API key and model configuration
- `src/app/models/agent.models.ts` — Shared TypeScript types for appointments, chat messages, and Gemini payloads
- `src/app/services/appointment-storage.service.ts` — `localStorage` wrapper + Angular Signals for appointments & chat persistence
- `src/app/services/agent.service.ts` — Multi-turn Gemini tool-calling loop with IST (`Asia/Kolkata`) system context
- `src/app/tools/tool-registry.ts` — Extensible `Record<string, AgentTool>` registry
- `src/app/tools/weather.tool.ts` — `getIndiaTemperature` using Open-Meteo Geocoding + Forecast APIs
- `src/app/tools/appointment.tool.ts` — `bookAppointment` (with conflict check) & `getAppointments`
- `src/app/tools/custom-fetch.tool.ts` — `fetchCustomUrlData` generic JSON/REST `fetch` tool
- `src/app/components/chat/` — Chat panel with message list, quick prompts, and live tool status badge
- `src/app/components/appointments/` — Live appointments sidebar/drawer synced with `localStorage`

## Setup & Run

1. Install dependencies (using Node 20+ / Node 22):
   ```bash
   npm install
   ```
2. Open `src/environments/environment.ts` and paste your Gemini API key:
   ```ts
   export const environment = {
     production: false,
     geminiApiKey: 'YOUR_ACTUAL_GEMINI_API_KEY',
     geminiModel: 'gemini-2.5-flash',
   };
   ```
3. Start the Angular dev server:
   ```bash
   npx ng serve
   ```
4. Open `http://localhost:4200/` in your browser.

## Extending with New Tools

1. Create a new `src/app/tools/<name>.tool.ts` exporting an `AgentTool`.
2. Add it to `TOOL_REGISTRY` in `src/app/tools/tool-registry.ts`.
