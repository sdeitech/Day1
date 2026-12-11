# Bloom & Dine agent (NestJS)

An AI concierge agent for a shop that is both a restaurant and a flower shop. It books tables and sells flowers
(optionally delivered to the booked table) using Claude tool-use. Data is in-memory (`src/shop/shop.service.ts`).

## Run
    cp .env.example .env   # add ANTHROPIC_API_KEY
    npm install
    npm run start:dev

## Use
    curl -X POST localhost:3000/agent/chat -H 'content-type: application/json' \
      -d '{"message":"Table for 2 tomorrow at 19:00 under Sam, plus 12 red roses at the table"}'
Reuse the returned `sessionId` to continue the conversation. `DELETE /agent/sessions/:id` resets it.

## Layout
- `src/agent/` – chat endpoint, agent loop, tool definitions
- `src/shop/` – booking and flower inventory/order logic
