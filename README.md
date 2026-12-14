# Agentic AI – Training Tasks

Each day's task lives in its own folder, with its own setup guide.

| Folder | Task |
|---|---|
| [Day1](Day1/) | Smart personal agent: chat web app (Angular + Node) that works out missing details, watches conditions like "if the temperature drops below 25°C", and acts with your approval. Runs on Gemini, OpenAI or Claude. See [Day1/README.md](Day1/README.md). |
| [Day2](Day2/) | Intake agent: speak or type a doctor's consultation or a freight enquiry, and it fills the right structured form (medical or logistics), shows exactly where each value came from (text span and audio time), validates everything and asks for what's missing. See [Day2/README.md](Day2/README.md). |

To run a day's project, open its folder and follow its README, for example (Day 2 is the same, with `cd Day2`; it runs on port 3001):

```
cd Day1
npm install
npm start
```

API keys go in each project's own `.env` file (e.g. `Day1/.env`). `.env` files are never committed.
