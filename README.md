# to-do-application-grp9

A simple and user-friendly To-Do List application for managing daily tasks and activities.

**TaskFlow** — Angular 20 + Express.js + PostgreSQL with an AI-powered smart task creator.

## Features

- User & admin portals with JWT authentication
- Task CRUD with priority, category, status, due dates and filters
- Per-user categories, dashboard stats and admin oversight
- **AI Smart Task Creator** — describe tasks in plain language ("submit my project next
  Friday at 5 PM"), review the extracted editable previews, and confirm to save.
  Powered by Google Gemini. See [AI_SMART_TASK_CREATOR.md](AI_SMART_TASK_CREATOR.md).

## Run locally

```bash
# Backend (port 5000)
cd backend
npm install
cp .env.example .env      # add GEMINI_API_KEY to enable AI (optional)
npm run dev

# Frontend (port 4200) — in a second terminal
cd frontend
npm install
npm start
```

Seeded logins: `admin@taskflow.dev` / `admin123` · `alex.morgan@taskflow.dev` / `taskflow2026`

## Tests

```bash
cd backend && npm test              # 14/14 core regression
cd backend && npm run test:ai-tasks # 13/13 AI Smart Task Creator suite (needs GEMINI_API_KEY)
cd frontend && npm run build        # production build
```

## Documentation

| File | Contents |
|------|----------|
| [AI_SMART_TASK_CREATOR.md](AI_SMART_TASK_CREATOR.md) | Feature overview, workflow, API reference, DB change |
| [GEMINI_INTEGRATION_GUIDE.md](GEMINI_INTEGRATION_GUIDE.md) | Key setup, model config, error handling, testing |
| [AI_FEATURE_TESTING.md](AI_FEATURE_TESTING.md) | Test matrix, results, known limitations |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Vercel + Render + Neon deployment guide |
