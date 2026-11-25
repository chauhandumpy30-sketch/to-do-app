/**
 * TaskFlow AI Layer Verification Suite (Phase 2/3)
 *
 * Run with:  npm run test:ai     (from backend/)
 *
 * Covers (no real API key required for most tests):
 *  - JSON parsing / sanitization / provider allowlist unit checks
 *  - Authentication & admin authorization on /api/ai routes
 *  - Request validation (provider, message, title)
 *  - Graceful degradation when a provider is not configured (503)
 *  - Invalid API key error mapping (network call to provider)
 *  - Rate limiting (429)
 *  - Live generation tests (automatically run only when a real key is configured)
 */

const http = require('http');
const app = require('./src/app');

function request(server, method, path, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    const options = {
      hostname: '127.0.0.1',
      port: addr.port,
      path,
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {
          json = data;
        }
        resolve({ status: res.statusCode, headers: res.headers, body: json });
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function runTests() {
  console.log('====================================================');
  console.log('   TaskFlow AI Integration Verification Suite');
  console.log('====================================================\n');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const results = [];
  function record(step, name, passed, details) {
    console.log(`${passed ? '✅ PASS' : '❌ FAIL'} [Step ${step}] ${name}: ${details}`);
    results.push({ step, name, passed, details });
  }

  const aiService = require('./src/services/ai/aiService');

  try {
    /* ------------------- Unit checks (no network) ------------------- */

    // 1. Provider allowlist rejects unknown providers
    let threw = false;
    try {
      aiService.getProviderService('https://evil.example.com');
    } catch (e) {
      threw = e.code === 'AI_INVALID_PROVIDER' && e.statusCode === 400;
    }
    record(1, 'Provider allowlist rejects arbitrary providers', threw,
      threw ? 'non-allowlisted provider rejected with 400' : 'accept/reject logic broken');

    // 2. parseJsonResponse handles plain, fenced and wrapped JSON
    const p1 = aiService.parseJsonResponse('{"a":1}');
    const p2 = aiService.parseJsonResponse('```json\n{"b":2}\n```');
    const p3 = aiService.parseJsonResponse('Here is your result: {"c":3} — done!');
    record(2, 'JSON parser handles plain/fenced/wrapped output',
      p1.a === 1 && p2.b === 2 && p3.c === 3,
      `parsed ${[p1.a, p2.b, p3.c].join(',')}`);

    // 3. parseJsonResponse rejects garbage
    threw = false;
    try {
      aiService.parseJsonResponse('I could not do that.');
    } catch (e) {
      threw = e.code === 'AI_INVALID_RESPONSE';
    }
    record(3, 'JSON parser rejects invalid AI output', threw, 'garbage input raises AI_INVALID_RESPONSE');

    // 4. Task context never includes user IDs or emails
    const ctx = aiService.buildUserTaskContext(
      [
        { title: 'T1', status: 'Pending', priority: 'High', dueDate: '2026-01-01', category: 'Work', userId: '7', userEmail: 'x@y.z' },
      ],
      '2026-11-25'
    );
    const ctxJson = JSON.stringify(ctx);
    record(4, 'AI task context excludes user IDs/emails',
      !ctxJson.includes('userId') && !ctxJson.includes('userEmail') && ctxJson.includes('"title":"T1"'),
      'context contains only task fields');

    // 5. Priority sanitization matches app rules
    const pri = [aiService.sanitizePriority('high'), aiService.sanitizePriority('Critical'), aiService.sanitizePriority('LOW')];
    record(5, 'Priority sanitization matches Low/Medium/High',
      pri[0] === 'High' && pri[1] === 'Medium' && pri[2] === 'Low',
      `high→${pri[0]}, Critical→${pri[1]}, LOW→${pri[2]}`);

    /* ------------------- API security checks ------------------- */

    const timestamp = Date.now();
    let userToken = null;
    let freshUserToken = null;
    let adminToken = null;

    // 6. Unauthenticated requests are rejected
    let res = await request(server, 'POST', '/api/ai/assistant', {}, { message: 'hi' });
    record(6, 'Unauthenticated AI request rejected',
      res.status === 401, `status ${res.status}`);

    res = await request(server, 'GET', '/api/ai/status');
    record(7, 'Unauthenticated status request rejected',
      res.status === 401, `status ${res.status}`);

    // 8. Register + login a regular user
    res = await request(server, 'POST', '/api/auth/register', {}, {
      fullName: 'AI Tester',
      email: `ai_user_${timestamp}@college.edu`,
      password: 'StrongPassword123!',
    });
    const regOk = res.status === 201 || res.status === 200;
    res = await request(server, 'POST', '/api/auth/login', {}, {
      email: `ai_user_${timestamp}@college.edu`,
      password: 'StrongPassword123!',
    });
    userToken = res.body && res.body.token;
    record(8, 'User registration + login', regOk && Boolean(userToken),
      userToken ? 'user token acquired' : `login failed: ${JSON.stringify(res.body)}`);

    // 9. Status endpoint returns allowlist without secrets
    res = await request(server, 'GET', '/api/ai/status', { Authorization: `Bearer ${userToken}` });
    const providers = (res.body && res.body.providers) || [];
    const names = providers.map((p) => p.provider);
    const noSecrets = !JSON.stringify(res.body).toLowerCase().includes('api') ||
      !JSON.stringify(res.body).match(/AQ\.[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{10,}/);
    record(9, 'GET /api/ai/status returns provider allowlist, no keys',
      res.status === 200 && names.includes('gemini') && names.includes('grok') && noSecrets,
      `providers: ${names.join(', ')}`);

    // 10. Invalid provider rejected
    res = await request(server, 'POST', '/api/ai/assistant', { Authorization: `Bearer ${userToken}` },
      { provider: 'https://evil.example.com/v1', message: 'hello' });
    record(10, 'Invalid provider rejected (400)',
      res.status === 400 && res.body && res.body.success === false,
      `status ${res.status}: ${(res.body && res.body.message || '').slice(0, 80)}`);

    // 11. Missing message rejected
    res = await request(server, 'POST', '/api/ai/assistant', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini' });
    record(11, 'Missing message rejected (400)',
      res.status === 400 && res.body && Array.isArray(res.body.errors),
      `status ${res.status}`);

    // 12. Missing title on breakdown rejected
    res = await request(server, 'POST', '/api/ai/task-breakdown', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini', title: '' });
    record(12, 'Empty task title rejected (400)',
      res.status === 400, `status ${res.status}`);

    // 13. Regular user cannot access admin AI routes
    res = await request(server, 'POST', '/api/ai/admin-insights', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini' });
    record(13, 'Regular user blocked from admin AI routes (403)',
      res.status === 403, `status ${res.status}`);

    res = await request(server, 'POST', '/api/ai/admin-report', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini', reportType: 'weekly' });
    const blockedReport = res.status === 403;
    res = await request(server, 'POST', '/api/ai/admin-assistant', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini', message: 'How many users?' });
    record(14, 'Regular user blocked from admin report & assistant (403)',
      blockedReport && res.status === 403, `report ${blockedReport ? 403 : '??'}, assistant ${res.status}`);

    /* ------------------- Graceful degradation ------------------- */

    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
    const grokConfigured = Boolean(process.env.XAI_API_KEY);

    // 15. User assistant responds cleanly (configured → AI call, unconfigured → 503)
    res = await request(server, 'POST', '/api/ai/assistant', { Authorization: `Bearer ${userToken}` },
      { provider: 'gemini', message: 'What tasks should I complete today?' });
    if (geminiConfigured) {
      record(15, 'Gemini assistant live call',
        res.status === 200 && res.body && typeof res.body.reply === 'string',
        res.status === 200 ? `reply received (${res.body.reply.length} chars)` : `status ${res.status}: ${JSON.stringify(res.body).slice(0, 160)}`);
    } else {
      record(15, 'Assistant degrades gracefully without API key',
        res.status === 503 && res.body && res.body.code === 'AI_NOT_CONFIGURED',
        `status ${res.status} code ${(res.body && res.body.code) || 'n/a'}`);
    }

    // 16. Admin routes reachable for admins (configured → AI call, unconfigured → 503)
    // Registration never allows role escalation, so log in with the seeded admin account.
    res = await request(server, 'POST', '/api/auth/login', {}, {
      email: 'admin@taskflow.dev',
      password: 'admin123',
    });
    adminToken = res.body && res.body.token;
    const isAdmin = adminToken && res.body.user && res.body.user.role === 'admin';
    record(16, 'Seeded admin login', Boolean(isAdmin),
      isAdmin ? 'admin token acquired' : `login failed: ${JSON.stringify(res.body).slice(0, 160)}`);

    res = await request(server, 'POST', '/api/ai/admin-insights', { Authorization: `Bearer ${adminToken}` },
      { provider: 'gemini', period: 'current' });
    if (geminiConfigured) {
      record(17, 'Admin insights live call',
        res.status === 200 && res.body && res.body.insights,
        res.status === 200 ? 'insights generated from real stats' : `status ${res.status}: ${JSON.stringify(res.body).slice(0, 160)}`);
    } else {
      record(17, 'Admin insights degrades gracefully without API key',
        res.status === 503 && res.body && res.body.code === 'AI_NOT_CONFIGURED',
        `status ${res.status} code ${(res.body && res.body.code) || 'n/a'}`);
    }

    /* ------------------- Provider error mapping ------------------- */

    // 18. Invalid API key maps to a friendly 502 (network call, works with or without real keys)
    const savedGeminiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'invalid-key-for-testing-12345';
    try {
      res = await request(server, 'POST', '/api/ai/task-description', { Authorization: `Bearer ${userToken}` },
        { provider: 'gemini', title: 'Prepare final-year project presentation' });
      const ok = res.status === 502 || res.status === 504;
      record(18, 'Invalid Gemini key mapped to friendly error',
        ok && res.body && /gemini/i.test(res.body.message || '') && !/invalid-key-for-testing/.test(JSON.stringify(res.body)),
        `status ${res.status}: ${(res.body && res.body.message || '').slice(0, 90)}`);
    } finally {
      if (savedGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = savedGeminiKey;
    }

    /* ------------------- Live generation (only with real keys) ------------------- */

    if (geminiConfigured) {
      res = await request(server, 'POST', '/api/ai/task-breakdown', { Authorization: `Bearer ${userToken}` },
        { provider: 'gemini', title: 'Develop a complete To-Do application', description: 'Full-stack app with auth' });
      const subs = res.body && res.body.subtasks;
      record(19, 'Gemini task breakdown returns validated subtasks',
        res.status === 200 && Array.isArray(subs) && subs.length >= 3 &&
        subs.every((s) => s.title && ['Low', 'Medium', 'High'].includes(s.priority)),
        res.status === 200 ? `${subs.length} subtasks` : `status ${res.status}: ${JSON.stringify(res.body).slice(0, 160)}`);
    } else {
      record(19, 'Gemini task breakdown (skipped — no GEMINI_API_KEY)', true, 'skipped');
    }

    if (grokConfigured) {
      res = await request(server, 'POST', '/api/ai/task-priority', { Authorization: `Bearer ${userToken}` },
        { provider: 'grok', title: 'Submit tax forms', dueDate: '2026-11-27', currentPriority: 'Low' });
      const s = res.body && res.body.suggestion;
      record(20, 'Grok priority prediction returns valid suggestion',
        res.status === 200 && s && ['Low', 'Medium', 'High'].includes(s.priority) && s.reason,
        res.status === 200 ? `priority ${s.priority}` : `status ${res.status}: ${JSON.stringify(res.body).slice(0, 160)}`);
    } else {
      record(20, 'Grok priority prediction (skipped — no XAI_API_KEY)', true, 'skipped');
    }

    /* ------------------- Rate limiting (fresh user) ------------------- */

    res = await request(server, 'POST', '/api/auth/register', {}, {
      fullName: 'Rate Limit User',
      email: `ai_rate_${timestamp}@college.edu`,
      password: 'StrongPassword123!',
    });
    res = await request(server, 'POST', '/api/auth/login', {}, {
      email: `ai_rate_${timestamp}@college.edu`,
      password: 'StrongPassword123!',
    });
    freshUserToken = res.body && res.body.token;

    let rateLimited = false;
    let lastStatus = 0;
    for (let i = 0; i < 25; i++) {
      // Invalid provider: the rate limiter runs before validation, so this
      // consumes quota instantly without making any AI network calls.
      res = await request(server, 'POST', '/api/ai/assistant', { Authorization: `Bearer ${freshUserToken}` },
        { provider: 'not-a-real-provider', message: `ping ${i}` });
      lastStatus = res.status;
      if (res.status === 429) {
        rateLimited = true;
        break;
      }
    }
    record(21, 'Rate limiter returns 429 after burst',
      rateLimited, rateLimited ? `429 after burst (last ${lastStatus})` : `no 429 in 25 requests (last ${lastStatus})`);

    /* ------------------- Regression: existing endpoints ------------------- */

    res = await request(server, 'GET', '/api/health');
    record(22, 'Regression: /api/health still works',
      res.status === 200 && res.body && res.body.status === 'OK', `status ${res.status}`);

    res = await request(server, 'GET', '/api/tasks', { Authorization: `Bearer ${userToken}` });
    record(23, 'Regression: GET /api/tasks still works',
      res.status === 200 && res.body && Array.isArray(res.body.tasks), `status ${res.status}`);

    res = await request(server, 'GET', '/api/admin/stats', { Authorization: `Bearer ${adminToken}` });
    record(24, 'Regression: GET /api/admin/stats still works',
      res.status === 200 && res.body && res.body.stats, `status ${res.status}`);
  } catch (error) {
    console.error('\n💥 Test suite crashed:', error);
    results.push({ step: 0, name: 'suite', passed: false, details: String(error.message) });
  } finally {
    server.close();
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;
  console.log('\n====================================================');
  console.log(`   Results: ${passed} passed, ${failed} failed, ${results.length} total`);
  console.log('====================================================');

  const geminiOn = Boolean(process.env.GEMINI_API_KEY);
  const grokOn = Boolean(process.env.XAI_API_KEY);
  console.log(`   Providers: gemini=${geminiOn ? 'CONFIGURED' : 'not configured'}, grok=${grokOn ? 'CONFIGURED' : 'not configured'}`);
  console.log('====================================================\n');

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
