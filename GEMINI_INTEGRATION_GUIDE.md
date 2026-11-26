# Gemini Integration Guide

How the AI Smart Task Creator connects TaskFlow to Google Gemini — setup, configuration,
backend integration, error handling, and testing.

## 1. Gemini API Setup

1. Get a key at [Google AI Studio](https://aistudio.google.com/apikey).
2. Create `backend/.env` (git-ignored) and add:

```env
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-3.5-flash-lite   # optional, this is the default
AI_TIMEOUT_MS=30000                  # optional, default 30000
```

3. Restart the backend after editing `.env` (dotenv loads once at startup).

> **Security rules followed by this project**
> - The key lives **only** on the backend; it is never sent to the browser, never accepted
>   from request bodies/query strings, and never appears in API responses
>   (`GET /api/ai-tasks/providers` reports `configured: true/false` only).
> - `.env` is git-ignored. `.env.example` contains **empty placeholders only**.
> - Never commit a real key. If a key ever lands in git history, revoke it immediately
>   at AI Studio and generate a new one.

## 2. Model Configuration

| Env var | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | *(none)* | If unset/empty → feature disables itself gracefully (`503 AI_NOT_CONFIGURED`) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Fast, cheap, good at structured JSON |
| `AI_TIMEOUT_MS` | `30000` | Per-attempt timeout; exceeded → `504 AI_TIMEOUT` |

The service reads these **at call time** (not cached at boot), so changing them only needs
a server restart, and tests can swap the key to simulate failures.

## 3. Backend Integration

### Architecture

```
routes/aiTaskRoutes.js          authenticateToken → size guard → validator → rate limit
        │
controllers/aiTaskController.js identity (req.user), user categories, orchestration
        │
services/aiTaskService.js       prompt building · independent output validation
        │                       · date/timezone resolution · confirm re-validation
services/geminiService.js       official @google/genai SDK · timeout · retry · error mapping
        │
models/taskModel.js + categoryModel.js   (existing task-creation logic — reused, not duplicated)
```

### SDK usage (`geminiService.js`)

```js
const { GoogleGenAI } = require('@google/genai');
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const res = await ai.models.generateContent({
  model: 'gemini-3.5-flash-lite',
  contents: prompt,
  config: {
    systemInstruction: systemPrompt,
    responseMimeType: 'application/json',   // structured JSON output
    temperature: 0.2,
    maxOutputTokens: 4096,
  },
});
```

Key design points:

- **Structured JSON output** — `responseMimeType: 'application/json'` makes Gemini emit
  parseable JSON; the prompt additionally forbids markdown/fences, and `parseModelOutput()`
  strips fences defensively before `JSON.parse`.
- **Modular provider surface** — controllers only call `generateJson()` / `generateText()`
  and `providerStatus()`. Adding another provider later means adding a sibling service and
  a provider switch — the task workflow does not change.
- **Timeout** — every call wrapped in `Promise.race` against `AI_TIMEOUT_MS`.
- **Retry** — one automatic retry (1.2 s backoff) for *transient* codes only
  (`AI_UNAVAILABLE`, `AI_RATE_LIMITED`, `AI_TIMEOUT`). Auth/config errors
  (`AI_AUTH_FAILED`, `AI_NOT_CONFIGURED`) **fail fast** — no pointless retries.

### Date & timezone handling

- The **backend** computes the reference date/time (`aiTaskService.getReferenceDate(timezone)`)
  using `Intl.DateTimeFormat` with the user's IANA timezone (sent by the frontend,
  validated, invalid values fall back to UTC).
- That reference (`2026-11-26`, `14:30`, timezone) is embedded in the prompt so Gemini
  resolves *today / tomorrow / next Friday / end of this week* correctly — avoiding
  UTC off-by-one-day errors.
- Output dates are re-validated server-side: strict `YYYY-MM-DD` + real-calendar round-trip;
  times strict `HH:MM`. Unspecified times stay `null` — **never defaulted to midnight**.

### Independent validation (never trust the model)

`aiTaskService.parseModelOutput()` re-checks everything after `JSON.parse`:

- title 2–200 chars (unusable entries dropped), description ≤ 2000
- priority coerced into `Low | Medium | High` (else `Medium`)
- due date/time format-checked, category ≤ 100 chars (else `Other`)
- max 10 tasks, max 5 questions (≤ 300 chars each)
- structurally unusable output → `502 AI_INVALID_RESPONSE` (never a crash)

`validateAiConfirm()` (middleware) re-validates the user-edited previews again before any
INSERT — including against the priority/status allowlists from the real database schema.

## 4. Error Handling

| Condition | HTTP | `code` | Behavior |
|---|---|---|---|
| No/invalid JWT | 401 | — | Standard auth middleware |
| Empty / too-long instruction | 400 | — | Validator, before any AI call |
| Rate limited (10/min parse) | 429 | `RATE_LIMITED` | In-memory per-user limiter |
| Body too large | 413 | — | Content-Length guard (16 KB parse / 64 KB confirm) |
| `GEMINI_API_KEY` missing | 503 | `AI_NOT_CONFIGURED` | Clear message; page shows amber notice; manual creation unaffected |
| Key rejected by Google | 503 | `AI_AUTH_FAILED` | Fail fast (no retry) |
| Provider quota/overload | 503 | `AI_RATE_LIMITED` / `AI_UNAVAILABLE` | 1 retry, then graceful error toast |
| Timeout > 30 s | 504 | `AI_TIMEOUT` | 1 retry, then graceful error toast |
| Unparseable model output | 502 | `AI_INVALID_RESPONSE` | Sanitized message, no raw model text leaked |
| Unexpected server error | 500 | `AI_INTERNAL_ERROR` | Logged server-side only |

The frontend (`ai-task.service.ts → errorMessage()`) surfaces `message` / `errors[]` from
any of these as a red inline banner or toast — the app never breaks, and **manual task
creation keeps working with AI fully down** (verified by Test 9/10 in the suite).

## 5. Testing

```bash
cd backend
npm test             # 14/14 — core auth/task regression (must stay green)
npm run test:ai-tasks # 13/13 — AI suite (needs a valid GEMINI_API_KEY)
```

The AI suite boots the Express app in-process and covers: providers (no key leak),
date/time/priority/category extraction, multi-task splitting, clarification questions,
the confirmation gate (nothing saved pre-confirm), auth + cross-user isolation,
**invalid-key graceful failure**, rate limiting, backend validation, and manual-creation
regression. See `AI_FEATURE_TESTING.md` for the full matrix.

Quick manual checks:

```bash
# Provider status (no key in response)
curl -H "Authorization: Bearer $TOKEN" http://localhost:5000/api/ai-tasks/providers

# Parse
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"text":"Call Rahul tomorrow at 4 PM","timezone":"Asia/Kolkata"}' \
  http://localhost:5000/api/ai-tasks/parse
```
