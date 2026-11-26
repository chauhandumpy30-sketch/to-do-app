/**
 * AI Smart Task Creator — Verification Suite (10 required test cases + extras)
 * Run: npm run test:ai-tasks
 *
 * Boots the Express app in-process (same pattern as test-auth-tasks.js).
 * Requires GEMINI_API_KEY in backend/.env for live AI tests.
 */
const http = require('http');
const app = require('./src/app');
const aiTaskService = require('./src/services/aiTaskService');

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

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().split('T')[0];
}

async function runTests() {
  console.log('====================================================');
  console.log('   TaskFlow AI Smart Task Creator Verification Suite');
  console.log('====================================================\n');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const results = [];

  function record(stepNumber, testName, passed, details) {
    const symbol = passed ? '✅ PASS' : '❌ FAIL';
    console.log(`${symbol} [Step ${stepNumber}] ${testName}: ${details}`);
    results.push({ stepNumber, testName, passed, details });
  }

  const realKey = process.env.GEMINI_API_KEY || '';
  const auth = (token) => ({ Authorization: `Bearer ${token}` });
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Pace live AI calls to respect free-tier provider rate limits
  const parse = async (token, text) => {
    await pause(700);
    return request(server, 'POST', '/api/ai-tasks/parse', auth(token), { text });
  };
  let user1Token = null;
  let user2Token = null;

  try {
    /* ------------------------------- Setup: logins ------------------------------- */
    const login1 = await request(server, 'POST', '/api/auth/login', {}, {
      email: 'alex.morgan@taskflow.dev',
      password: 'taskflow2026',
    });
    user1Token = login1.body && login1.body.token;

    const login2 = await request(server, 'POST', '/api/auth/login', {}, {
      email: 'admin@taskflow.dev',
      password: 'admin123',
    });
    user2Token = login2.body && login2.body.token;

    if (!user1Token || !user2Token) {
      throw new Error('Could not log in test users. Is the database seeded?');
    }

    /* --------------------- Step 1: providers status (no key leak) --------------------- */
    const prov = await request(server, 'GET', '/api/ai-tasks/providers', auth(user1Token));
    const gemini = prov.body && prov.body.providers && prov.body.providers.find((p) => p.id === 'gemini');
    const keyLeaked = realKey && JSON.stringify(prov.body).includes(realKey);
    record(
      1,
      'Provider status endpoint',
      prov.status === 200 && gemini && gemini.configured === true && !keyLeaked,
      `status ${prov.status}, configured=${gemini && gemini.configured}, key_exposed=${Boolean(keyLeaked)}`
    );

    /* --------------------- Step 2 (Test 1): simple task --------------------- */
    const ref = aiTaskService.getReferenceDate(undefined); // same reference the backend uses
    const tomorrow = addDays(ref.date, 1);

    const t1 = await parse(user1Token, 'Complete my assignment tomorrow.');
    const t1tasks = (t1.body && t1.body.tasks) || [];
    const t1task = t1tasks[0];
    record(
      2,
      'Test 1 — Simple task (tomorrow resolved)',
      t1.status === 200 && t1tasks.length === 1 && t1task.due_date === tomorrow,
      `status ${t1.status}, tasks=${t1tasks.length}, due_date=${t1task && t1task.due_date} (expected ${tomorrow})`
    );

    /* --------------------- Step 3 (Test 2): date + time --------------------- */
    const t2 = await parse(user1Token, 'Submit my project next Friday at 5 PM. It is very important.');
    const t2task = t2.body && t2.body.tasks && t2.body.tasks[0];
    let isFriday = false;
    if (t2task && t2task.due_date) {
      const [y, m, d] = t2task.due_date.split('-').map(Number);
      isFriday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 5;
    }
    record(
      3,
      'Test 2 — Date & time extraction',
      t2.status === 200 && t2task && t2task.due_time === '17:00' && t2task.priority === 'High' && isFriday,
      `due_date=${t2task && t2task.due_date} (Friday=${isFriday}), due_time=${t2task && t2task.due_time}, priority=${t2task && t2task.priority}`
    );

    /* --------------------- Step 4 (Test 3): urgency → High --------------------- */
    const t3 = await parse(user1Token, 'Complete my scholarship application urgently.');
    const t3task = t3.body && t3.body.tasks && t3.body.tasks[0];
    record(
      4,
      'Test 3 — Priority detection (urgency → High)',
      t3.status === 200 && t3task && t3task.priority === 'High',
      `status=${t3.status}, priority=${t3task && t3task.priority}, body=${JSON.stringify(t3.body).slice(0, 200)}`
    );

    /* --------------------- Step 5 (Test 4): multiple tasks --------------------- */
    const t4 = await parse(
      user1Token,
      'Tomorrow finish my DBMS assignment, prepare for AI viva on Monday, and call my teammate at 4 PM.'
    );
    const t4tasks = (t4.body && t4.body.tasks) || [];
    record(
      5,
      'Test 4 — Multiple tasks from one instruction',
      t4.status === 200 && t4tasks.length === 3,
      `extracted ${t4tasks.length} tasks (expected 3): ${t4tasks.map((t) => t.title).join(' | ')}`
    );

    /* --------------------- Step 6 (Test 5): clarification --------------------- */
    const t5 = await parse(user1Token, 'Complete my project next week.');
    const t5questions = (t5.body && t5.body.questions) || [];
    record(
      6,
      'Test 5 — Smart follow-up question for ambiguous input',
      t5.status === 200 && t5.body && t5.body.requires_clarification === true && t5questions.length >= 1,
      `requires_clarification=${t5.body && t5.body.requires_clarification}, questions=${JSON.stringify(t5questions)}`
    );

    /* --------------------- Step 7 (Test 6): category detection --------------------- */
    const t6 = await parse(user1Token, 'Prepare for my university examination.');
    const t6task = t6.body && t6.body.tasks && t6.body.tasks[0];
    const catOk =
      t6task &&
      typeof t6task.category === 'string' &&
      t6task.category.length > 0 &&
      (t6task.category_exists === true || t6task.category_exists === false);
    record(
      7,
      'Test 6 — Category detection',
      t6.status === 200 && catOk && t6task.category_exists === true,
      `status=${t6.status}, category="${t6task && t6task.category}", matches_existing=${t6task && t6task.category_exists}, body=${JSON.stringify(t6.body).slice(0, 200)}`
    );

    /* --------------------- Step 8 (Test 7): nothing saved before confirm --------------------- */
    const before = await request(server, 'GET', '/api/tasks', auth(user1Token));
    const beforeCount = before.body.tasks.length;
    const distinctiveTitle = 'AI test — confirm gate task';

    const t7 = await parse(user1Token, `Finish the ${distinctiveTitle} checklist by tomorrow at 6 PM.`);
    const afterParse = await request(server, 'GET', '/api/tasks', auth(user1Token));
    const t7tasks = (t7.body && t7.body.tasks) || [];
    const gateParseOk =
      t7.status === 200 && t7tasks.length >= 1 && afterParse.body.tasks.length === beforeCount;

    // Now confirm → must save (only possible if parse produced a preview)
    const preview = t7tasks[0];
    let confirmStatus = 0;
    let afterConfirmCount = afterParse.body.tasks.length;
    let saved = null;
    if (preview) {
      const confirm = await request(server, 'POST', '/api/ai-tasks/confirm', auth(user1Token), {
        tasks: [{ ...preview, title: distinctiveTitle }],
      });
      confirmStatus = confirm.status;
      const afterConfirm = await request(server, 'GET', '/api/tasks', auth(user1Token));
      afterConfirmCount = afterConfirm.body.tasks.length;
      saved = afterConfirm.body.tasks.find((t) => t.title === distinctiveTitle);
    }
    record(
      8,
      'Test 7 — User confirmation gate (no auto-save)',
      gateParseOk && confirmStatus === 201 && afterConfirmCount === beforeCount + 1 && Boolean(saved),
      `parse_status=${t7.status}, count before/after parse=${beforeCount}/${afterParse.body.tasks.length}, confirm_status=${confirmStatus}, count after confirm=${afterConfirmCount}, dueTime=${saved && saved.dueTime}`
    );

    /* --------------------- Step 9 (Test 8): authentication & ownership --------------------- */
    const noAuth = await request(server, 'POST', '/api/ai-tasks/parse', {}, { text: 'Do something tomorrow.' });
    const asUser2 = await request(server, 'GET', '/api/tasks', auth(user2Token));
    const crossUserLeak = asUser2.body.tasks.some((t) => t.title === distinctiveTitle);
    record(
      9,
      'Test 8 — Authentication & cross-user isolation',
      noAuth.status === 401 && !crossUserLeak,
      `parse without token → ${noAuth.status} (expected 401), user2 sees user1's task=${crossUserLeak}`
    );

    /* --------------------- Step 10 (Test 9): AI failure → graceful --------------------- */
    process.env.GEMINI_API_KEY = 'invalid-key-for-ai-failure-test';
    const t9 = await parse(user1Token, 'Call the dentist tomorrow.');
    const manualStillWorks = await request(server, 'POST', '/api/tasks', auth(user1Token), {
      title: 'Manual task during AI outage',
      priority: 'Low',
      category: 'Personal',
      dueDate: tomorrow,
    });
    record(
      10,
      'Test 9 — Invalid API key → graceful error, manual flow intact',
      t9.status === 503 && t9.body.code === 'AI_AUTH_FAILED' && manualStillWorks.status === 201,
      `parse status=${t9.status}, code=${t9.body && t9.body.code}, message="${t9.body && t9.body.message}", manual create status=${manualStillWorks.status}`
    );

    /* --------------------- Step 11: rate limiting --------------------- */
    let saw429 = false;
    let lastStatus = 0;
    for (let i = 0; i < 15 && !saw429; i++) {
      const r = await request(server, 'POST', '/api/ai-tasks/parse', auth(user1Token), {
        text: 'Rate limit probe task tomorrow.',
      });
      lastStatus = r.status;
      if (r.status === 429) saw429 = true;
    }
    record(
      11,
      'Rate limiting on AI parse endpoint',
      saw429,
      saw429 ? `429 received after burst (last=${lastStatus})` : `no 429 after 15 rapid requests (last=${lastStatus})`
    );
    process.env.GEMINI_API_KEY = realKey; // restore

    /* --------------------- Step 12 (Test 10): manual creation regression --------------------- */
    const manual = await request(server, 'POST', '/api/tasks', auth(user1Token), {
      title: 'Plain manual task (regression)',
      description: 'Created without AI.',
      priority: 'Medium',
      category: 'Work',
      dueDate: ref.date,
    });
    const list = await request(server, 'GET', '/api/tasks', auth(user1Token));
    const manualPresent = list.body.tasks.some((t) => t.title === 'Plain manual task (regression)');
    record(
      12,
      'Test 10 — Manual task creation still works',
      manual.status === 201 && manualPresent,
      `create status=${manual.status}, present_in_list=${manualPresent}`
    );

    /* --------------------- Validation quick checks --------------------- */
    const empty = await request(server, 'POST', '/api/ai-tasks/parse', auth(user1Token), { text: '' });
    const badConfirm = await request(server, 'POST', '/api/ai-tasks/confirm', auth(user1Token), {
      tasks: [{ title: 'x', priority: 'Urgent', due_date: '2026-13-45', due_time: '25:99' }],
    });
    record(
      13,
      'Backend validation (empty input + malformed confirm)',
      empty.status === 400 && badConfirm.status === 400 && Array.isArray(badConfirm.body.errors) && badConfirm.body.errors.length >= 3,
      `parse empty → ${empty.status}, bad confirm → ${badConfirm.status} (${badConfirm.body.errors && badConfirm.body.errors.length} errors)`
    );
  } catch (err) {
    record(99, 'Suite execution', false, `Unexpected error: ${err.message}`);
    process.env.GEMINI_API_KEY = realKey;
  } finally {
    server.close();
  }

  const passed = results.filter((r) => r.passed).length;
  console.log('\n====================================================');
  console.log(`Summary: ${passed}/${results.length} Tests Passed`);
  console.log('====================================================');

  process.exit(passed === results.length ? 0 : 1);
}

runTests();
