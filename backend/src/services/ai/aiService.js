/**
 * Central AI service.
 *
 * - Validates the provider against an explicit allowlist (never accepts URLs/models from clients)
 * - Builds prompts for each TaskFlow AI feature
 * - Parses and validates structured JSON responses from AI providers
 *
 * Provider-specific code lives in geminiService.js / grokService.js.
 */

const geminiService = require('./geminiService');
const grokService = require('./grokService');

// Explicit allowlist: client-supplied provider names must match one of these keys.
const PROVIDERS = {
  gemini: geminiService,
  grok: grokService,
};

const ALLOWED_PRIORITIES = ['Low', 'Medium', 'High'];
const MAX_AI_CONTEXT_TASKS = 50; // never send the entire task database to a model

class AiError extends Error {
  constructor(code, message, statusCode = 500) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

function getProviderService(provider) {
  const name = String(provider || 'gemini').toLowerCase();
  const service = PROVIDERS[name];
  if (!service) {
    throw new AiError(
      'AI_INVALID_PROVIDER',
      `Unsupported AI provider "${name}". Allowed providers: ${Object.keys(PROVIDERS).join(', ')}.`,
      400
    );
  }
  return { name, service };
}

function providerStatus() {
  return Object.entries(PROVIDERS).map(([name, service]) => ({
    provider: name,
    configured: service.isConfigured(),
  }));
}

/**
 * Route a generation request to the selected provider.
 * Never silently switches providers — failures surface with the provider named.
 */
async function generateText({ provider, systemPrompt, prompt, json = false }) {
  const { name, service } = getProviderService(provider);

  if (!service.isConfigured()) {
    throw new AiError(
      'AI_NOT_CONFIGURED',
      `The "${name}" AI provider is not configured. Add its API key to the backend .env file.`,
      503
    );
  }

  try {
    return await service.generate({ systemPrompt, prompt, json });
  } catch (error) {
    if (error.code) {
      // Preserve provider-specific structured errors (name the provider for the user)
      if (!error.message.includes(name)) {
        error.message = `[${name}] ${error.message}`;
      }
      throw error;
    }
    throw new AiError('AI_PROVIDER_ERROR', `[${name}] AI request failed. Please try again.`, 502);
  }
}

/* ------------------------------------------------------------------ */
/* JSON parsing & validation helpers                                   */
/* ------------------------------------------------------------------ */

function parseJsonResponse(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an empty response. Please try again.', 502);
  }

  let text = raw.trim();
  // Strip markdown fences if the model ignored responseMimeType
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

  // If extra prose surrounds the JSON, extract the outermost object/array
  if (!text.startsWith('{') && !text.startsWith('[')) {
    const start = text.search(/[{[]/);
    const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (start !== -1 && end > start) text = text.slice(start, end + 1);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new AiError(
      'AI_INVALID_RESPONSE',
      'The AI returned an unreadable response. Please try again.',
      502
    );
  }
}

function clampString(value, maxLength, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLength);
}

function sanitizePriority(value, fallback = 'Medium') {
  const p = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const match = ALLOWED_PRIORITIES.find((x) => x.toLowerCase() === p);
  return match || fallback;
}

function sanitizeStatus(value, fallback = 'Pending') {
  const s = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const map = { pending: 'Pending', 'in progress': 'In Progress', completed: 'Completed' };
  return map[s] || fallback;
}

/* ------------------------------------------------------------------ */
/* Context builders — minimize what is sent to AI providers            */
/* ------------------------------------------------------------------ */

/**
 * Reduce the authenticated user's tasks to the fields needed for prompting.
 * Strips user IDs, emails and other account data; caps the number of tasks.
 */
function buildUserTaskContext(tasks, today) {
  const list = Array.isArray(tasks) ? tasks.slice(0, MAX_AI_CONTEXT_TASKS) : [];
  const rows = list.map((t) => ({
    title: clampString(t.title, 200),
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate || 'none',
    category: t.category || 'Other',
    overdue: Boolean(t.dueDate && t.dueDate < today && t.status !== 'Completed'),
    dueToday: t.dueDate === today,
  }));

  return {
    today,
    total: rows.length,
    counts: {
      pending: rows.filter((r) => r.status === 'Pending').length,
      inProgress: rows.filter((r) => r.status === 'In Progress').length,
      completed: rows.filter((r) => r.status === 'Completed').length,
      overdue: rows.filter((r) => r.overdue).length,
    },
    tasks: rows,
  };
}

/** Aggregate-only context for admin AI — no emails, no private task descriptions. */
function buildAdminStatsContext({ stats, monthlyActivity, statusBreakdown }) {
  return {
    stats,
    monthlyActivity: (monthlyActivity || []).map((m) => ({
      month: m.month,
      created: m.created,
      completed: m.completed,
    })),
    statusBreakdown: statusBreakdown
      ? {
          total: statusBreakdown.total,
          completed: statusBreakdown.completed,
          inProgress: statusBreakdown.inProgress,
          pending: statusBreakdown.pending,
        }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Prompt builders per feature                                         */
/* ------------------------------------------------------------------ */

const BASE_USER_SYSTEM = (today) =>
  `You are TaskFlow AI, the personal assistant inside TaskFlow, a task management app.
Today's date is ${today}.
Answer ONLY using the task data provided in the user message. Never invent tasks, dates, counts or statistics.
If the requested information is not in the provided data, say you do not have that information.
Be concise, friendly and practical. Use short paragraphs or bullet points.`;

const BASE_ADMIN_SYSTEM = `You are TaskFlow AI Admin Assistant, inside the admin console of TaskFlow, a task management app.
Answer ONLY using the aggregate statistics provided in the user message. Never invent numbers.
Never reveal passwords, API keys, tokens, user emails or individual private task descriptions.
Be concise, professional and action-oriented. Use bullet points where helpful.`;

function buildAssistantPrompt({ context, message, history }) {
  const systemPrompt = BASE_USER_SYSTEM(context.today);

  const contextBlock = `User's task data (JSON):
${JSON.stringify(context, null, 2)}`;

  const historyBlock =
    Array.isArray(history) && history.length
      ? `\n\nRecent conversation:\n${history
          .slice(-6)
          .map((h) => `${h.role === 'user' ? 'User' : 'TaskFlow AI'}: ${clampString(h.content, 500)}`)
          .join('\n')}`
      : '';

  const prompt = `${contextBlock}${historyBlock}\n\nUser question: ${clampString(message, 2000)}`;

  return { systemPrompt, prompt };
}

function buildBreakdownPrompt({ title, description }) {
  const systemPrompt = `You are TaskFlow AI, a task planning assistant.
Break the given task into smaller, actionable subtasks a student or professional can complete independently.
Respond ONLY with valid JSON in exactly this shape:
{
  "subtasks": [
    { "title": "Short subtask title", "description": "1-2 sentence description", "priority": "Low|Medium|High" }
  ]
}
Rules: 3 to 10 subtasks; each title 3-120 characters; priority must be Low, Medium or High; no extra commentary.`;

  const prompt = `Break this task into subtasks.

Task title: ${clampString(title, 200)}
Task description: ${clampString(description, 2000) || '(none provided)'}`;

  return { systemPrompt, prompt };
}

function buildPriorityPrompt({ title, description, dueDate, currentPriority, today }) {
  const systemPrompt = `You are TaskFlow AI, a task prioritization assistant.
Recommend a priority for the task based on its deadline, scope and current priority.
Respond ONLY with valid JSON in exactly this shape:
{
  "priority": "Low|Medium|High",
  "reason": "One sentence explaining why.",
  "recommendation": "One short actionable sentence for the user."
}
Rules: priority must be exactly Low, Medium or High; reason max 200 characters; recommendation max 200 characters; no extra commentary.`;

  const prompt = `Today's date: ${today}
Task title: ${clampString(title, 200)}
Task description: ${clampString(description, 2000) || '(none provided)'}
Due date: ${clampString(dueDate, 40) || 'not set'}
Current priority: ${clampString(currentPriority, 20) || 'not set'}

Recommend the correct priority as JSON.`;

  return { systemPrompt, prompt };
}

function buildDescriptionPrompt({ title, category }) {
  const systemPrompt = `You are TaskFlow AI, a task description writer.
Write a clear, structured task description for the given title.
Respond ONLY with valid JSON in exactly this shape:
{
  "description": "A structured paragraph describing purpose, important activities and expected completion result.",
  "objectives": ["objective 1", "objective 2"],
  "steps": ["step 1", "step 2", "step 3"]
}
Rules: description 60-400 words; 2-4 objectives; 3-6 steps; plain text only (no markdown); no extra commentary.`;

  const prompt = `Write a task description for:

Title: ${clampString(title, 200)}
Category: ${clampString(category, 50) || 'General'}

Return the JSON.`;

  return { systemPrompt, prompt };
}

function buildDailyPlanPrompt({ context, availableHours, date }) {
  const systemPrompt = `You are TaskFlow AI, a daily planning assistant.
Create a realistic schedule for the user's pending work, respecting deadlines and priorities.
Respond ONLY with valid JSON in exactly this shape:
{
  "schedule": [
    { "startTime": "09:00", "endTime": "10:30", "title": "Task title", "reason": "Why it is scheduled here." }
  ],
  "summary": "2-3 sentence overview of the plan."
}
Rules: 24-hour HH:MM times; chronological order; fit inside the user's available hours; use only tasks from the provided data; do not modify tasks — this is a suggestion only; no extra commentary.`;

  const prompt = `Date: ${date}
Available working hours: ${clampString(availableHours, 100) || '09:00-17:00'}

User's task data (JSON):
${JSON.stringify(context, null, 2)}

Generate the schedule as JSON.`;

  return { systemPrompt, prompt };
}

function buildInsightsPrompt({ context, period }) {
  const systemPrompt = `You are TaskFlow AI, the analytics assistant for TaskFlow administrators.
Analyze ONLY the aggregate statistics provided. Never invent numbers.
Respond ONLY with valid JSON in exactly this shape:
{
  "summary": "3-5 sentence executive summary of application task health.",
  "trends": "2-4 sentences on notable trends in the data.",
  "recommendations": ["recommendation 1", "recommendation 2", "recommendation 3"]
}
Rules: reference only numbers present in the data; recommendations must be concrete actions for an administrator; no extra commentary.`;

  const prompt = `Reporting period: ${clampString(period, 40) || 'current'}

Aggregate application statistics (JSON):
${JSON.stringify(context, null, 2)}

Generate the insights as JSON.`;

  return { systemPrompt, prompt };
}

function buildReportPrompt({ context, period, reportType }) {
  const systemPrompt = `You are TaskFlow AI, a reporting assistant for TaskFlow administrators.
Create a structured management report from ONLY the aggregate statistics provided. Never invent numbers.
Respond ONLY with valid JSON in exactly this shape:
{
  "title": "Report title",
  "overview": "3-6 sentence executive overview.",
  "highlights": [ { "label": "Metric name", "value": "value or short note" } ],
  "analysis": "1 short paragraph of task completion analysis.",
  "recommendations": ["action 1", "action 2"]
}
Rules: highlights must be derived from the provided statistics (4-8 items); no extra commentary.`;

  const prompt = `Report type: ${clampString(reportType, 40) || 'weekly'}
Period: ${clampString(period, 60) || 'current'}

Aggregate application statistics (JSON):
${JSON.stringify(context, null, 2)}

Generate the report as JSON.`;

  return { systemPrompt, prompt };
}

function buildAdminAssistantPrompt({ context, message, history }) {
  const systemPrompt = BASE_ADMIN_SYSTEM;

  const contextBlock = `Application statistics (JSON):
${JSON.stringify(context, null, 2)}`;

  const historyBlock =
    Array.isArray(history) && history.length
      ? `\n\nRecent conversation:\n${history
          .slice(-6)
          .map((h) => `${h.role === 'user' ? 'Admin' : 'TaskFlow AI'}: ${clampString(h.content, 500)}`)
          .join('\n')}`
      : '';

  const prompt = `${contextBlock}${historyBlock}\n\nAdmin question: ${clampString(message, 2000)}`;

  return { systemPrompt, prompt };
}

module.exports = {
  PROVIDERS,
  ALLOWED_PRIORITIES,
  AiError,
  getProviderService,
  providerStatus,
  generateText,
  parseJsonResponse,
  clampString,
  sanitizePriority,
  sanitizeStatus,
  buildUserTaskContext,
  buildAdminStatsContext,
  buildAssistantPrompt,
  buildBreakdownPrompt,
  buildPriorityPrompt,
  buildDescriptionPrompt,
  buildDailyPlanPrompt,
  buildInsightsPrompt,
  buildReportPrompt,
  buildAdminAssistantPrompt,
};
