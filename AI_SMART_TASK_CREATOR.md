# AI Smart Task Creator

## Feature Overview

The **AI Smart Task Creator** lets TaskFlow users create tasks using plain natural-language
instructions instead of filling out forms. Google Gemini parses the instruction, extracts
structured task details, and presents them as **editable previews**. Nothing is written to
the database until the user explicitly clicks **Confirm & Save**.

```
"Tomorrow I need to complete my DBMS assignment, prepare for my AI viva on Monday,
 and submit my project next Friday at 5 PM. The project submission is very important."
                    │
                    ▼
        ┌───────────────────────────┐
        │  POST /api/ai-tasks/parse │  (Gemini extraction + server-side validation)
        └───────────────────────────┘
                    │
                    ▼
   3 editable preview cards (title, description, category,
   priority, due date, due time — each removable)
   + smart follow-up questions if input is ambiguous
                    │
                    ▼  user reviews / edits / removes
        ┌────────────────────────────┐
        │ POST /api/ai-tasks/confirm │  (strict re-validation → PostgreSQL)
        └────────────────────────────┘
                    │
                    ▼
            Tasks saved ✅
```

## Main Functionality

| # | Capability | Details |
|---|---|---|
| 1 | Natural-language input | Free-form text, up to 2000 chars, with clickable example suggestions |
| 2 | Detail extraction | Title, description, due date (`YYYY-MM-DD`), due time (`HH:MM`), category, priority |
| 3 | Multi-task extraction | One sentence/paragraph → several independent task previews |
| 4 | Smart follow-ups | Ambiguous input ("next week", "call Rahul tomorrow") → concise clarification questions instead of guesses |
| 5 | Priority detection | "urgent/very important" → High, "when possible" → Low, otherwise Medium — deadlines alone are **not** auto-High |
| 6 | Category detection | Matched against the **user's real categories** (case-insensitive). Unknown suggestions are flagged "New category" and only created after explicit confirmation — never silently duplicated |
| 7 | Editable preview | Every field editable, each card removable, before anything is saved |
| 8 | Mandatory confirmation | `parse` never writes to the DB; only `confirm` does |
| 9 | Graceful degradation | Missing/invalid `GEMINI_API_KEY` → clear 503 message; manual task creation unaffected |
| 10 | Rate limiting | 10 parse + 20 confirm requests/minute per user, 16 KB/64 KB body caps |

## User Workflow

1. Sidebar → **Smart Create** (route `/ai/create`, JWT-protected).
2. Type an instruction (or click an example chip) → **Generate Tasks**.
3. Review the preview cards:
   - edit title / description / category / priority / due date / due time
   - remove any unwanted task
   - read any clarification questions (amber panel) and adjust
4. **Confirm & Save** (disabled while saving, no duplicate submissions) → tasks appear
   immediately in the dashboard / My Tasks list. **Start Over** discards everything.

### UI Description

- **Header** — gradient ⚡ icon, "AI Smart Task Creator", one-line explanation.
- **Amber notice** (only if AI unconfigured) — explains `GEMINI_API_KEY` is missing; manual flow still works.
- **Input card** — large textarea, six example chips, char counter, primary **Generate Tasks** button with spinner state.
- **Clarification panel** — amber box listing follow-up questions; note that answers can be typed above *or* fixed directly in the cards.
- **Preview cards** — `TASK n` badge, remove button, text inputs, category `<select>`, Low/Medium/High priority toggle buttons (color-coded), native date/time pickers; "No time stated — left empty on purpose" hint; "New category — it will be created when you save" hint.
- **Sticky confirmation bar** — "n tasks ready to save", **Start Over**, **Confirm & Save** with spinner.
- Fully responsive (single column on mobile, 2-column field grids from `sm:` up).

## API Endpoints

Base path: `/api/ai-tasks` — **all routes require `Authorization: Bearer <JWT>`**.
User identity always comes from the token (`req.user.id`), never from the request body.

### 1. `POST /api/ai-tasks/parse`

Request:

```json
{
  "text": "Submit my project next Friday at 5 PM. It is very important.",
  "timezone": "Asia/Kolkata"
}
```

`timezone` is optional (validated; falls back to UTC). Response:

```json
{
  "success": true,
  "requires_clarification": false,
  "questions": [],
  "tasks": [
    {
      "title": "Submit project",
      "description": "Submit the completed project.",
      "category": "Study",
      "category_exists": true,
      "priority": "High",
      "due_date": "2026-12-04",
      "due_time": "17:00"
    }
  ],
  "existing_categories": ["Work", "Personal", "Study", "Other"],
  "reference_date": "2026-11-26"
}
```

Errors: `400` validation · `401` no/invalid token · `429` rate limited ·
`503` `AI_NOT_CONFIGURED` / `AI_AUTH_FAILED` / `AI_RATE_LIMITED` / `AI_UNAVAILABLE` /
`AI_TIMEOUT` · `502` `AI_INVALID_RESPONSE` / `AI_EMPTY_RESPONSE`.

### 2. `POST /api/ai-tasks/confirm`

Request — user-edited previews:

```json
{
  "tasks": [
    {
      "title": "Submit project",
      "description": "Submit the completed project.",
      "category": "Study",
      "priority": "High",
      "due_date": "2026-12-04",
      "due_time": "17:00"
    }
  ]
}
```

Server-side: strict re-validation (title 2–200, priority/status allowlists, real calendar
dates, `HH:MM` times, category ≤100 chars) → `categoryModel.findOrCreate` (dedupe by name)
→ `taskModel.create` (same logic as manual creation). Response `201`:

```json
{
  "success": true,
  "message": "Task \"Submit project\" created successfully!",
  "tasks": [ { "id": "12", "title": "Submit project", "dueDate": "2026-12-04", "dueTime": "17:00", "...": "..." } ]
}
```

### 3. `GET /api/ai-tasks/providers`

```json
{
  "success": true,
  "providers": [
    { "id": "gemini", "name": "Google Gemini", "configured": true, "model": "gemini-3.5-flash-lite" }
  ]
}
```

**API keys are never included in any response.**

## Database Changes

One additive column (no new tables, no migrations framework):

```sql
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due_time TIME;
```

Already applied to `database/schema.sql` (both `CREATE TABLE` and the safe-migration
section). For an existing database run:

```bash
cd backend
node src/config/initDb.js "postgresql://USER:PASSWORD@HOST:5432/DATABASE?sslmode=require"
```

or execute the `ALTER TABLE` statement above in psql. Existing rows are untouched
(`due_time` is `NULL`).

## Files

**Created**
- `backend/src/services/geminiService.js` — official `@google/genai` wrapper (env-only key, timeout, retry, error mapping)
- `backend/src/services/aiTaskService.js` — prompt builder + independent output validation + date/timezone resolution
- `backend/src/controllers/aiTaskController.js` — parse / confirm / providers
- `backend/src/routes/aiTaskRoutes.js` — JWT + size guards + rate limits + validators
- `backend/src/middleware/rateLimitMiddleware.js` — in-memory limiter, body-size guard
- `backend/test-ai-tasks.js` — 13-step verification suite (`npm run test:ai-tasks`)
- `frontend/src/app/services/ai-task.service.ts` — typed Angular client
- `frontend/src/app/components/pages/ai-task-creator/ai-task-creator.component.ts` — the page

**Modified**
- `backend/src/app.js` (mount route), `backend/src/middleware/validationMiddleware.js` (2 validators),
  `backend/src/models/taskModel.js` (`due_time`), `backend/src/config/db.js` (demo-mode `due_time`),
  `database/schema.sql`, `backend/.env.example`, `backend/package.json`
- `frontend/src/app/app.routes.ts`, `components/layout/sidebar/sidebar.component.ts`, `models/task.model.ts` (`dueTime`)

## Run & Demonstrate

```bash
# Backend (port 5000) — needs GEMINI_API_KEY in backend/.env
cd backend && npm install && npm run dev

# Frontend (port 4200)
cd frontend && npm install && npm start
```

1. Log in (`alex.morgan@taskflow.dev` / `taskflow2026`).
2. Sidebar → **Smart Create**.
3. Paste: `Tomorrow finish my DBMS assignment, prepare for AI viva on Monday, and call my teammate at 4 PM.`
4. **Generate Tasks** → three editable previews appear.
5. Edit/remove something → **Confirm & Save** → check **My Tasks**.

Tests: `npm test` (14/14 core regression) · `npm run test:ai-tasks` (13/13 AI suite).
