/**
 * AI Task Extraction Service
 *
 * Builds the Gemini prompt for natural-language task parsing and — just as
 * importantly — independently validates everything the model returns.
 * The AI output is NEVER trusted blindly: every field is checked against the
 * application's real conventions (priority Low|Medium|High, status values,
 * YYYY-MM-DD dates, HH:MM times, user's existing categories).
 */

const geminiService = require('./geminiService');
const { AiError } = geminiService;

const PRIORITIES = ['Low', 'Medium', 'High'];
const STATUSES = ['Pending', 'In Progress', 'Completed'];
const MAX_TASKS_PER_PARSE = 10;

/* ----------------------------- Date / time helpers ----------------------------- */

function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

function isValidTimeString(value) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  return true;
}

/**
 * Resolve the reference date/time in the user's timezone.
 * This is what Gemini uses to interpret "tomorrow", "next Friday", etc.,
 * which prevents off-by-one-day errors from UTC conversion.
 */
function getReferenceDate(timezone) {
  let tz = 'UTC';
  if (typeof timezone === 'string' && timezone.trim()) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone.trim() });
      tz = timezone.trim();
    } catch {
      tz = 'UTC'; // invalid timezone string → fall back safely
    }
  }

  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now); // en-CA → YYYY-MM-DD

  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now); // HH:MM

  return { date, time, timezone: tz };
}

/* --------------------------------- Prompting --------------------------------- */

function buildParsePrompt({ text, reference, existingCategories }) {
  const categoryList =
    existingCategories && existingCategories.length
      ? existingCategories.join(', ')
      : 'Work, Personal, Study, Other';

  const systemPrompt = [
    'You are the task-extraction engine of TaskFlow, a to-do application.',
    'You convert one natural-language instruction into structured task JSON.',
    'Respond with JSON ONLY — no markdown, no commentary, no code fences.',
    '',
    'JSON shape:',
    '{',
    '  "requires_clarification": boolean,',
    '  "questions": [string],',
    '  "tasks": [',
    '    {',
    '      "title": string (short, imperative, <= 120 chars, no dates/times inside),',
    '      "description": string (1-2 sentences, or ""),',
    '      "category": string (short label),',
    '      "priority": "Low" | "Medium" | "High",',
    '      "due_date": "YYYY-MM-DD" or null,',
    '      "due_time": "HH:MM" (24-hour) or null',
    '    }',
    '  ]',
    '}',
    '',
    'Rules:',
    '1. Extract EVERY distinct task from the instruction as a separate entry.',
    '2. Resolve relative dates (today, tomorrow, this Sunday, next Friday, end of this week)',
    `   against the reference date ${reference.date} (current time ${reference.time}, timezone ${reference.timezone}).`,
    '   Never place a date in the past unless the user explicitly asked for one.',
    '3. due_time only when the user stated a time. NEVER invent a time; never use 00:00 as a default.',
    '   If no time is stated, due_time must be null.',
    '4. Priority rules — deadlines alone are NOT automatically High:',
    '   - explicit urgency/importance ("urgent", "very important", "critical") → High',
    '   - explicit low stakes ("when possible", "whenever", "no rush") → Low',
    '   - otherwise → Medium',
    '5. category: pick the closest label. The user\'s existing categories are: ' + categoryList + '.',
    '   Prefer matching one of them; otherwise give a short sensible label (e.g. Study, Work, Health).',
    '6. Only include information the user actually provided. Never invent dates, times, people or details.',
    '7. Clarification: if a task is genuinely ambiguous or missing information that matters',
    '   (e.g. "next week" with no day, "call Rahul tomorrow" with no time), set',
    '   requires_clarification to true and add a short, specific question (max 3 questions).',
    '   Still include any tasks that ARE fully resolvable. Do NOT ask questions when the',
    '   provided information is sufficient.',
    '8. If the instruction contains no task at all, return {"requires_clarification": true,',
    '   "questions": ["Please describe a task you would like to create."], "tasks": []}.',
  ].join('\n');

  const prompt = `User instruction:\n"""\n${text}\n"""\n\nExtract the task JSON now.`;

  return { systemPrompt, prompt };
}

/* ------------------------- Independent output validation ------------------------- */

function stripFences(raw) {
  let s = String(raw).trim();
  const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) s = fence[1].trim();
  // Fallback: first {...} block
  if (!s.startsWith('{')) {
    const start = s.indexOf('{');
    const end = s.lastIndexOf('}');
    if (start !== -1 && end > start) s = s.slice(start, end + 1);
  }
  return s;
}

function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (title.length < 2) return null; // unusable task → drop rather than save junk

  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 2000) : '';

  let priority = typeof raw.priority === 'string' ? raw.priority.trim() : '';
  priority = PRIORITIES.find((p) => p.toLowerCase() === priority.toLowerCase()) || 'Medium';

  let dueDate = raw.due_date ?? raw.dueDate ?? null;
  if (dueDate === '' || dueDate === 'null' || dueDate === undefined) dueDate = null;
  if (dueDate !== null && !isValidDateString(String(dueDate))) dueDate = null;

  let dueTime = raw.due_time ?? raw.dueTime ?? null;
  if (dueTime === '' || dueTime === 'null' || dueTime === undefined) dueTime = null;
  if (dueTime !== null) {
    dueTime = String(dueTime);
    if (dueTime.length === 5 && isValidTimeString(dueTime)) {
      // keep HH:MM
    } else if (/^([01]\d|2[0-3]):[0-5]\d}:?[0-5]\d?$/.test(dueTime)) {
      dueTime = dueTime.slice(0, 5);
    } else {
      dueTime = null;
    }
  }

  let category = typeof raw.category === 'string' ? raw.category.trim() : '';
  category = category.slice(0, 100);
  if (!category) category = 'Other';

  return {
    title: title.slice(0, 200),
    description,
    category,
    priority,
    due_date: dueDate,
    due_time: dueTime,
  };
}

/**
 * Parse + validate the raw model output. Throws AiError(502) when the model
 * returned something structurally unusable.
 */
function parseModelOutput(raw) {
  let data;
  try {
    data = JSON.parse(stripFences(raw));
  } catch {
    throw new AiError(502, 'AI_INVALID_RESPONSE', 'The AI returned an unreadable response. Please try again.');
  }

  if (!data || typeof data !== 'object' || !Array.isArray(data.tasks)) {
    throw new AiError(502, 'AI_INVALID_RESPONSE', 'The AI returned an unexpected format. Please try again.');
  }

  const tasks = data.tasks
    .map(normalizeTask)
    .filter(Boolean)
    .slice(0, MAX_TASKS_PER_PARSE);

  const questions = (Array.isArray(data.questions) ? data.questions : [])
    .filter((q) => typeof q === 'string' && q.trim())
    .map((q) => q.trim().slice(0, 300))
    .slice(0, 5);

  const requiresClarification = Boolean(data.requires_clarification) || questions.length > 0;

  if (tasks.length === 0 && questions.length === 0) {
    // Model gave neither tasks nor questions → unusable
    throw new AiError(502, 'AI_INVALID_RESPONSE', 'The AI could not extract any tasks. Please rephrase your instruction.');
  }

  return { requires_clarification: requiresClarification, questions, tasks };
}

/**
 * Match each extracted category against the user's EXISTING categories.
 * New (unknown) categories are flagged — they are only created after the
 * user explicitly confirms, never silently.
 */
function matchCategories(extraction, existingCategories) {
  const existing = (existingCategories || []).map((c) => String(c));
  const questions = [...extraction.questions];
  const newCategories = new Set();

  const tasks = extraction.tasks.map((t) => {
    const match = existing.find((c) => c.toLowerCase() === t.category.toLowerCase());
    if (match) {
      return { ...t, category: match, category_exists: true };
    }
    newCategories.add(t.category);
    return { ...t, category_exists: false };
  });

  for (const cat of newCategories) {
    questions.push(
      `"${cat}" is not one of your existing categories. Keep it (a new category will be created) or pick an existing one in the preview.`
    );
  }

  return {
    requires_clarification: extraction.requires_clarification || newCategories.size > 0,
    questions: questions.slice(0, 5),
    tasks,
  };
}

/* ------------------------------ Confirm validation ------------------------------ */

function validateConfirmedTasks(tasks) {
  const errors = [];

  if (!Array.isArray(tasks) || tasks.length === 0) {
    return { errors: ['No tasks provided to save.'] };
  }
  if (tasks.length > 20) {
    return { errors: ['Too many tasks in one request (max 20).'] };
  }

  tasks.forEach((t, i) => {
    const label = `Task ${i + 1}`;
    if (!t || typeof t !== 'object') {
      errors.push(`${label}: invalid task object.`);
      return;
    }
    if (!t.title || typeof t.title !== 'string' || t.title.trim().length < 2 || t.title.trim().length > 200) {
      errors.push(`${label}: title must be 2-200 characters.`);
    }
    if (t.description !== undefined && t.description !== null && typeof t.description !== 'string') {
      errors.push(`${label}: description must be text.`);
    } else if (typeof t.description === 'string' && t.description.length > 5000) {
      errors.push(`${label}: description is too long (max 5000 characters).`);
    }
    if (t.priority !== undefined && !PRIORITIES.includes(t.priority)) {
      errors.push(`${label}: priority must be one of ${PRIORITIES.join(', ')}.`);
    }
    if (t.status !== undefined && t.status !== null && !STATUSES.includes(t.status)) {
      errors.push(`${label}: status must be one of ${STATUSES.join(', ')}.`);
    }
    if (t.due_date !== undefined && t.due_date !== null && t.due_date !== '' && !isValidDateString(String(t.due_date))) {
      errors.push(`${label}: due date must be a valid YYYY-MM-DD date.`);
    }
    if (t.due_time !== undefined && t.due_time !== null && t.due_time !== '' && !isValidTimeString(String(t.due_time))) {
      errors.push(`${label}: due time must be a valid HH:MM time.`);
    }
    if (t.category !== undefined && t.category !== null && t.category !== '') {
      if (typeof t.category !== 'string' || t.category.trim().length < 1 || t.category.trim().length > 100) {
        errors.push(`${label}: category must be 1-100 characters.`);
      }
    }
  });

  return { errors };
}

module.exports = {
  PRIORITIES,
  STATUSES,
  isValidDateString,
  isValidTimeString,
  getReferenceDate,
  buildParsePrompt,
  parseModelOutput,
  matchCategories,
  validateConfirmedTasks,
};
