# AI Productivity Agent — Phase 1

Monorepo (npm workspaces): `backend` (Express + TypeScript + Drizzle ORM + PostgreSQL) and `frontend` (Next.js 14 App Router + TypeScript + Tailwind).

## What's done (Phase 1)

- Multi-user auth (signup/login/logout, session cookie, bcrypt password hashing).
- Full data model migrated to Postgres (17 tables: users, tasks, subtasks, projects, categories, goals, goal milestones, habits, habit logs, focus sessions, daily schedules, schedule blocks, productivity reviews, AI recommendations, notifications, user preferences, activity logs).
- Task/Subtask/Project/Category CRUD, task complete/postpone actions, per-user data isolation enforced via `userId` + cascade deletes.
- Dashboard reading real data only (today's tasks, completed/pending/overdue counts, active projects) — no invented numbers.
- Sidebar with all 12 required pages; the 9 not yet built (AI Assistant, Daily Planner, Calendar, Goals, Habits, Focus Mode, Analytics, Reviews, Settings) are clearly labeled placeholders, not silently broken links.

**Note on the ORM**: the plan called for Prisma. This sandbox's network policy blocks Prisma's engine-binary host (`binaries.prisma.sh`), and disabling that checksum verification was (correctly) refused as a safety bypass — so the backend uses **Drizzle ORM** instead (pure TypeScript/JS, no native binary download, same "ORM or equivalent" requirement from the plan). On your own machine, with normal internet access, Prisma would likely work fine if you'd rather switch back; Drizzle has no such restriction either way and is a reasonable permanent choice.

## Prerequisites

- Node.js 20+ and npm 10+
- PostgreSQL 16 (either via Docker, or installed locally)

## Setup

```bash
git clone <this repo>
cd ai-productivity-agent
npm install --workspaces

cp .env.example backend/.env
# edit backend/.env: set DATABASE_URL, SESSION_SECRET, ANTHROPIC_API_KEY (Phase 2+)
```

### Database

**Option A — Docker** (if the Docker daemon is running on your machine):
```bash
docker compose up -d db
```

**Option B — local Postgres install** (what this environment used, since Docker's daemon wasn't available in the sandbox):
```bash
sudo service postgresql start
sudo -u postgres psql -c "CREATE USER app WITH PASSWORD 'app' CREATEDB;"
sudo -u postgres psql -c "CREATE DATABASE productivity_agent OWNER app;"
```
Either way, `DATABASE_URL` in `backend/.env` should end up as:
`postgresql://app:app@localhost:5432/productivity_agent`

Then run migrations:
```bash
cd backend
npx drizzle-kit generate   # only needed again if you change src/db/schema.ts
npx drizzle-kit migrate
```

### Run both apps

```bash
# terminal 1
cd backend && npm run dev     # http://localhost:4000

# terminal 2
cd frontend && npm run dev    # http://localhost:3000
```

Create `frontend/.env.local`:
```
NEXT_PUBLIC_API_URL=http://localhost:4000
```

## Manually verifying Phase 1

1. Visit `http://localhost:3000` → redirects to `/dashboard` → redirects to `/login` (no session).
2. Sign up at `/signup`.
3. Add a project on `/projects`.
4. Add a task on `/tasks` with a deadline in the past — it should show up under "Overdue" on `/dashboard`.
5. Check the task off on `/tasks` — "Completed today" on the dashboard should increment and the task should stop counting as overdue/pending.

This exact flow (signup → create project → create task → complete it → see it reflected on the dashboard) was run end-to-end against the live API during the build and confirmed working.

## What's next (Phase 2)

Task Management Agent (natural-language task creation via the Claude API), the `AgentOrchestrator`, the confirmation gate for destructive actions, and the chat interface — as laid out in the architecture plan.
