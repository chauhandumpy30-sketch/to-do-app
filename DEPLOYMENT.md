# TaskFlow — Deployment Guide (Vercel + Render + Neon)

> **Architecture:** Angular frontend → Vercel (static CDN),
> Express API → Render (free web service),
> PostgreSQL → Neon (free serverless).
> The frontend calls `/api` on its own origin; Vercel proxies those requests to Render
> (see `vercel.json`), so CORS stays simple.

---

## Prerequisites

- A [GitHub](https://github.com) account
- A [Vercel](https://vercel.com) account (free Hobby tier)
- A [Render](https://render.com) account (free Starter tier)
- A [Neon](https://neon.tech) account (free tier)
- Your Gemini API key (https://aistudio.google.com/apikey)

---

## Step 1 — Push the code to GitHub

This repo is already initialized and committed locally. Create an empty GitHub
repository (no README) and push:

```bash
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

> `node_modules/`, `dist/`, and `.env` are git-ignored — **your API keys are never pushed.**

---

## Step 2 — Create the PostgreSQL database (Neon)

1. Sign in at https://neon.tech → **Create project** (name: `taskflow`, region: closest to you).
2. Copy the **connection string** (looks like
   `postgresql://user:pass@ep-xxx.aws.neon.tech/neondb?sslmode=require`).
3. Initialize the schema **from your machine** (uses the committed `database/schema.sql` + `database/seed.sql`):

   ```bash
   cd backend
   node src/config/initDb.js "postgresql://user:pass@ep-xxx.aws.neon.tech/neondb?sslmode=require"
   ```

   Expected output: `Database Setup Verified Successfully!` with user/category/task counts.
   This also creates the seeded logins:
   - **Admin:** `admin@taskflow.dev` / `admin123`
   - **User:** `alex.morgan@taskflow.dev` / `taskflow2026`

---

## Step 3 — Deploy the backend (Render)

1. Render → **New** → **Web Service** → connect your GitHub repo.
2. Settings:
   | Field | Value |
   |---|---|
   | Root Directory | `backend` |
   | Runtime | `Node` |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Instance Type | `Free` |
3. **Environment** (Environment tab → Add Environment Variable):

   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | *your Neon connection string from Step 2* |
   | `JWT_SECRET` | *a long random string you invent* |
   | `GEMINI_API_KEY` | *your Gemini key* |
   | `XAI_API_KEY` | *(optional) your xAI key* |
   | `CLIENT_URL` | *your Vercel URL — fill in after Step 5, e.g. `https://taskflow.vercel.app`* |

4. **Create Web Service** → wait for deploy → note your URL, e.g.
   `https://taskflow-backend.onrender.com`
5. Verify: open `https://taskflow-backend.onrender.com/api/health` → should return JSON with `"status": "OK"`.

> ⚠️ **Free tier:** Render puts services to sleep after ~15 min of inactivity.
> The first request after idle takes 30–60 s (cold start), then it's fast.

---

## Step 4 — Point Vercel's proxy at your Render URL

Edit `vercel.json` in the repo root and replace the placeholder:

```json
"destination": "https://taskflow-backend.onrender.com/api/:path*"
```

with **your actual Render URL** from Step 3, then commit and push:

```bash
git add vercel.json
git commit -m "Point API proxy at Render backend"
git push
```

---

## Step 5 — Deploy the frontend (Vercel)

1. Vercel → **Add New… → Project** → import your GitHub repo.
2. Vercel auto-detects the root `vercel.json` (builds `frontend`, outputs `frontend/dist/taskflow/browser`). Keep the defaults.
3. **Deploy** → wait for the build → open your URL
   (e.g. `https://taskflow.vercel.app`).
4. **Back in Render:** set `CLIENT_URL` to this exact Vercel URL, then **Save** → Render redeploys automatically.

---

## Step 6 — Verify the live app

| Check | Expected |
|---|---|
| Open your Vercel URL | Login page loads |
| Login `admin@taskflow.dev` / `admin123` | Admin dashboard |
| Login `alex.morgan@taskflow.dev` / `taskflow2026` | User dashboard with seeded tasks |
| Sidebar → **AI Assistant** | Ask a question → live Gemini reply |
| Sidebar → **Smart Planner** | Generates a schedule from your tasks |
| Task card → ⚡ | AI breakdown works |
| Create Task → *Generate with AI* / *AI Suggest* | Description & priority suggestions |
| Reload a deep link (e.g. `/ai/assistant`) | Works (SPA rewrite) |

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Vercel site shows HTML for `/api/...` calls | `vercel.json` destination still has the placeholder — Step 4 |
| `password authentication failed for user` in Render logs | `DATABASE_URL` wrong, or you ran `initDb.js` against a different DB — Step 2 |
| AI says "not configured" | `GEMINI_API_KEY` missing in Render env → add it → Render redeployes |
| CORS error in browser console | `CLIENT_URL` in Render must exactly match the Vercel URL (https, no trailing slash) |
| "No pending tasks to plan" | Normal — that account has no pending tasks |
| Render cold starts feel slow | Free tier sleeps; upgrade to Starter ($7/mo) to remove |
| Data disappeared | Free-tier DBs may pause; Neon dashboard → check project status |

## Local development (unchanged)

```bash
# Terminal 1
cd backend && node server.js          # http://localhost:5000

# Terminal 2
cd frontend && npm start              # http://localhost:4200
```

Add keys to `backend/.env` and **restart the backend** after any edit.
