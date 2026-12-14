---
description: Start the hotel booking agent (web UI or terminal) and smoke-test it
argument-hint: [web|cli]
---

Start the booking agent in mode: $ARGUMENTS (default: web).

1. Check that `.env` exists and has `GEMINI_API_KEY`. If not, tell the user to copy `.env.example` to `.env` and add a free key from https://aistudio.google.com/apikey. Never print the key.
2. Run `npm test` first. Stop and report if anything fails.
3. web: run `npm start` in the background, then smoke-test:
   `curl -s localhost:3000/api/health` and
   `curl -s -X POST localhost:3000/api/chat -H 'content-type: application/json' -d '{"session_id":"smoke","message":"What rooms do you have?"}'`
4. cli: tell the user to run `npm run cli` in their own terminal, because it is interactive.
5. Report the model in use, the agent that answered, and the tools it called.
