# AI Feature Testing

Verification of the **AI Smart Task Creator** against the 10 required test cases, plus
regression coverage proving existing TaskFlow functionality is untouched.

**How to run**

```bash
cd backend
npm test              # Core regression (14 tests) — no AI key needed
npm run test:ai-tasks # AI suite (13 tests)  — needs valid GEMINI_API_KEY
```

**Environment used for these results:** Windows, Node 20+, local PostgreSQL unavailable →
app ran in its documented in-memory demo mode, Gemini model `gemini-3.5-flash-lite`,
reference date 2026-11-26 (UTC).

---

## A. Required Test Cases (suite: `test-ai-tasks.js`, 13/13 passed)

| # | Test | Input | Expected | Actual | Result |
|---|------|-------|----------|--------|--------|
| 1 | Simple task | `Complete my assignment tomorrow.` | 1 task, date = tomorrow | 1 task, `due_date=2026-11-27` (= tomorrow) | ✅ |
| 2 | Date & time | `Submit my project next Friday at 5 PM. It is very important.` | Friday date + `17:00` | `due_date=2026-12-04` (verified Friday), `due_time=17:00`, `priority=High` | ✅ |
| 3 | Priority detection | `Complete my scholarship application urgently.` | High | `priority=High` | ✅ |
| 4 | Multiple tasks | `Tomorrow finish my DBMS assignment, prepare for AI viva on Monday, and call my teammate at 4 PM.` | 3 previews | 3 tasks: `Finish DBMS assignment \| Prepare for AI viva \| Call teammate` | ✅ |
| 5 | Missing info | `Complete my project next week.` | Clarification question | `requires_clarification=true`, questions: *"What specific day next week is the project due?"*, *"What time should the project be completed by?"* — and the resolvable task still extracted | ✅ |
| 6 | Category detection | `Prepare for my university examination.` | Existing/appropriate category | `category="Study"`, `category_exists=true` (matched the user's real category) | ✅ |
| 7 | User confirmation | parse → count → confirm → count | Nothing saved before confirm | count `5 → 5` after parse, `5 → 6` after confirm; saved task carries `dueTime=18:00` | ✅ |
| 8 | Authentication | parse with no token; user2 reads user1's list | 401; no cross-user leak | `401` without token; user2 does **not** see user1's AI-created task | ✅ |
| 9 | AI API failure | `GEMINI_API_KEY=invalid` → parse | Graceful error, app intact | `503 AI_AUTH_FAILED` "The AI provider rejected the configured API key."; manual task create still `201` | ✅ |
| 10 | Manual creation | `POST /api/tasks` (no AI) | Works normally | `201`, task present in list — also covered by the 14/14 core suite | ✅ |

**Additional suite coverage**

| Step | Check | Actual |
|------|-------|--------|
| 1 | Provider status exposes no key | `configured=true`, `key_exposed=false` |
| 11 | Rate limiting | burst → `429` after limit |
| 13 | Backend validation | empty instruction → `400`; malformed confirm (bad priority/date/time/title) → `400` with 4 field errors |

## B. Regression (suite: `test-auth-tasks.js`)

**14/14 passed** after the feature was added — registration/login/logout, task CRUD,
filters, status transitions, categories, admin oversight. Confirms the pre-existing
application is unmodified in behavior.

**Frontend:** `ng build` succeeds (initial bundle 591 kB). Browser-verified:
login → sidebar **Smart Create** → `/ai/create` renders → real user instruction
(*"i have my viva on next monday and i have to compelet my project work on tommaro"*)
→ 2 correct previews (`Complete project work` due 2026-11-27 High · `Attend viva`
due 2026-11-30 Medium, both **Study**) → edit → **Confirm & Save** → sidebar task count
`5 → 7` and both tasks persisted with correct dates. Zero console errors.

## C. Known Limitations

1. **In-memory demo mode category display** — when local PostgreSQL is unavailable, the
   demo store hardcodes `category_name: 'Work'` on inserted rows (pre-existing behavior),
   so newly created tasks *display* as Work in that mode even though the correct
   `category_id` is stored. On real PostgreSQL (Neon/Render/local) the JOIN returns the
   true category — verified `category_id` linkage in code path.
2. **AI output is probabilistic** — dates/titles can occasionally differ in wording
   between runs (temperature 0.2). All fields are user-editable before saving, and the
   backend independently re-validates every value, so bad output can never corrupt data.
3. **Clarification is advisory** — the UI shows follow-up questions but does not block
   saving; users may answer above *or* simply fix the preview cards. This keeps the flow
   fast for sufficient inputs (per spec: "do not ask unnecessary questions").
4. **Transient provider 503s** — Gemini free tier occasionally returns overload errors
   under rapid bursts. Mitigated with one automatic retry (1.2 s) and test-suite pacing
   (700 ms between live calls); if it still surfaces, the user sees a friendly retry message.
5. **Rate limiter is in-memory** — per-process only (fine for the single-instance Render
   free tier; a multi-instance deployment would need a shared store such as Redis).
6. **`due_time` is display/save-only** — no reminder scheduler exists in TaskFlow, so a
   due time is stored (`tasks.due_time TIME`) and shown but does not trigger notifications.
7. **No streaming** — responses arrive in one shot (typically 1–3 s); a loading spinner
   covers the wait instead of token-by-token streaming.

## D. Test Artifacts

- Suite output: `13/13 Tests Passed` (`npm run test:ai-tasks`)
- Regression output: `14/14 Tests Passed` (`npm test`)
- Build output: `Application bundle generation complete` (`npm run build`)
- Browser: screenshots captured during live verification; zero console errors on `/ai/create`
