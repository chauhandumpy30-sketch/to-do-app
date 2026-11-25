/**
 * AI feature controller — 8 endpoints under /api/ai.
 *
 * Security rules applied here:
 * - User endpoints build context from the JWT user ID only (never a client-supplied user ID).
 * - Admin endpoints are additionally protected by requireAdmin in the route file.
 * - Request bodies are validated before any AI call.
 * - AI output is parsed, validated and sanitized — never trusted directly.
 * - Errors never expose API keys, stack traces or provider internals.
 */

const taskModel = require('../models/taskModel');
const aiService = require('../services/ai/aiService');

const { AiError } = aiService;

const VALID_PRIORITIES = ['Low', 'Medium', 'High'];
const MAX_HISTORY = 10;
const TIME_REGEX = /^([01]?\d|2[0-3]):[0-5]\d$/;

function getToday() {
  return new Date().toISOString().split('T')[0];
}

/* ----------------------------- validation ----------------------------- */

function validateProvider(req, res) {
  const provider = req.body.provider === undefined ? 'gemini' : req.body.provider;
  if (typeof provider !== 'string' || !/^[a-z0-9-]{1,20}$/i.test(provider)) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: ['Provider must be "gemini" or "grok".'],
    });
    return null;
  }
  try {
    aiService.getProviderService(provider); // throws AiError(400) when not in allowlist
    return provider.toLowerCase();
  } catch (error) {
    res.status(error.statusCode || 400).json({
      success: false,
      message: error.message,
      code: error.code || 'AI_INVALID_PROVIDER',
    });
    return null;
  }
}

function validateMessage(value, errors, field = 'message') {
  if (!value || typeof value !== 'string' || !value.trim()) {
    errors.push('A message is required.');
    return '';
  }
  if (value.length > 2000) {
    errors.push('Message must be 2000 characters or fewer.');
    return '';
  }
  return value.trim();
}

function validateTitle(value, errors) {
  if (!value || typeof value !== 'string' || value.trim().length < 2) {
    errors.push('Task title is required and must be at least 2 characters.');
    return '';
  }
  if (value.length > 200) {
    errors.push('Task title must be 200 characters or fewer.');
    return '';
  }
  return value.trim();
}

function sanitizeHistory(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
    .slice(-MAX_HISTORY)
    .map((h) => ({ role: h.role, content: h.content.slice(0, 500) }));
}

function sendValidation(res, errors) {
  return res.status(400).json({ success: false, message: 'Validation failed', errors });
}

function sendAiError(res, error) {
  if (error instanceof AiError || error.code) {
    return res.status(error.statusCode || 502).json({
      success: false,
      message: error.message || 'AI request failed.',
      code: error.code || 'AI_PROVIDER_ERROR',
    });
  }
  console.error('[AI] Unexpected error:', error);
  return res.status(500).json({
    success: false,
    message: 'An unexpected error occurred while processing your AI request.',
    code: 'AI_INTERNAL_ERROR',
  });
}

/* ------------------------- shared data loaders ------------------------- */

async function loadUserTasks(userId) {
  return taskModel.findByUserId(userId);
}

async function loadAdminContext() {
  const [stats, monthlyActivity, statusBreakdown] = await Promise.all([
    taskModel.getAdminStats(),
    taskModel.getMonthlyActivity(),
    taskModel.getStatusBreakdown(),
  ]);
  return aiService.buildAdminStatsContext({ stats, monthlyActivity, statusBreakdown });
}

/* ------------------------------ endpoints ------------------------------ */

const aiController = {
  /** GET /api/ai/status — which providers are configured (no key values exposed) */
  async getStatus(req, res) {
    res.status(200).json({ success: true, providers: aiService.providerStatus() });
  },

  /** POST /api/ai/assistant — user personal assistant */
  async assistant(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const message = validateMessage(req.body.message, errors);
    if (errors.length) return sendValidation(res, errors);

    try {
      const tasks = await loadUserTasks(req.user.id);
      const context = aiService.buildUserTaskContext(tasks, getToday());
      const { systemPrompt, prompt } = aiService.buildAssistantPrompt({
        context,
        message,
        history: sanitizeHistory(req.body.history),
      });

      const reply = await aiService.generateText({ provider, systemPrompt, prompt });
      res.status(200).json({ success: true, reply, provider });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/task-breakdown — generate subtask suggestions */
  async taskBreakdown(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const title = validateTitle(req.body.title, errors);
    const description =
      typeof req.body.description === 'string' ? req.body.description.slice(0, 2000) : '';
    if (errors.length) return sendValidation(res, errors);

    try {
      const { systemPrompt, prompt } = aiService.buildBreakdownPrompt({ title, description });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      const source = Array.isArray(parsed) ? parsed : parsed.subtasks;
      if (!Array.isArray(source)) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid breakdown. Please try again.', 502);
      }

      const subtasks = source
        .filter((s) => s && typeof s === 'object')
        .map((s) => ({
          title: aiService.clampString(s.title, 120),
          description: aiService.clampString(s.description, 1000),
          priority: VALID_PRIORITIES.includes(String(s.priority).trim())
            ? String(s.priority).trim()
            : 'Medium',
        }))
        .filter((s) => s.title.length >= 2)
        .slice(0, 10);

      if (!subtasks.length) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid breakdown. Please try again.', 502);
      }

      res.status(200).json({ success: true, subtasks, provider });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/task-priority — recommend a priority (client updates only after confirmation) */
  async taskPriority(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const title = validateTitle(req.body.title, errors);
    const description =
      typeof req.body.description === 'string' ? req.body.description.slice(0, 2000) : '';
    const dueDate = typeof req.body.dueDate === 'string' ? req.body.dueDate.slice(0, 40) : '';
    const currentPriority =
      typeof req.body.currentPriority === 'string' ? req.body.currentPriority.slice(0, 20) : '';
    if (currentPriority && !VALID_PRIORITIES.includes(currentPriority)) {
      errors.push(`Current priority must be one of: ${VALID_PRIORITIES.join(', ')}`);
    }
    if (errors.length) return sendValidation(res, errors);

    try {
      const { systemPrompt, prompt } = aiService.buildPriorityPrompt({
        title,
        description,
        dueDate,
        currentPriority,
        today: getToday(),
      });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      if (!parsed || typeof parsed !== 'object' || !VALID_PRIORITIES.includes(parsed.priority)) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid priority suggestion. Please try again.', 502);
      }

      res.status(200).json({
        success: true,
        suggestion: {
          priority: parsed.priority,
          reason: aiService.clampString(parsed.reason, 300),
          recommendation: aiService.clampString(parsed.recommendation, 300),
        },
        provider,
      });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/task-description — generate a structured task description */
  async taskDescription(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const title = validateTitle(req.body.title, errors);
    const category = typeof req.body.category === 'string' ? req.body.category.slice(0, 50) : '';
    if (errors.length) return sendValidation(res, errors);

    try {
      const { systemPrompt, prompt } = aiService.buildDescriptionPrompt({ title, category });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      const description = parsed && typeof parsed.description === 'string' ? parsed.description.trim() : '';
      if (description.length < 20) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid description. Please try again.', 502);
      }

      const toStringList = (value, maxItems, maxLength) =>
        (Array.isArray(value) ? value : [])
          .filter((x) => typeof x === 'string' && x.trim())
          .map((x) => x.trim().slice(0, maxLength))
          .slice(0, maxItems);

      res.status(200).json({
        success: true,
        description: description.slice(0, 4000),
        objectives: toStringList(parsed.objectives, 5, 200),
        steps: toStringList(parsed.steps, 8, 200),
        provider,
      });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/daily-plan — suggest a schedule (never modifies tasks) */
  async dailyPlan(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const availableHours =
      typeof req.body.availableHours === 'string' ? req.body.availableHours.trim().slice(0, 100) : '';
    const date = typeof req.body.date === 'string' && req.body.date ? req.body.date.slice(0, 10) : getToday();

    if (availableHours && !/^\d{1,2}:\d{2}\s*[-–to]+\s*\d{1,2}:\d{2}$/i.test(availableHours)) {
      errors.push('Available hours must look like "09:00-17:00".');
    }
    if (errors.length) return sendValidation(res, errors);

    try {
      const tasks = await loadUserTasks(req.user.id);
      const pending = tasks.filter((t) => t.status !== 'Completed');

      // Fail fast (before spending an AI call) when there is nothing to plan
      if (!pending.length) {
        return res.status(400).json({
          success: false,
          message: 'You have no pending tasks to plan. Add some tasks first.',
          code: 'AI_NO_TASKS',
        });
      }

      const context = aiService.buildUserTaskContext(pending, getToday());

      const { systemPrompt, prompt } = aiService.buildDailyPlanPrompt({
        context,
        availableHours,
        date,
      });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      const source = parsed && Array.isArray(parsed.schedule) ? parsed.schedule : [];
      const schedule = source
        .filter((s) => s && typeof s === 'object')
        .map((s) => ({
          startTime: aiService.clampString(s.startTime, 5),
          endTime: aiService.clampString(s.endTime, 5),
          title: aiService.clampString(s.title, 200),
          reason: aiService.clampString(s.reason, 300),
        }))
        .filter(
          (s) =>
            s.title.length >= 2 &&
            TIME_REGEX.test(s.startTime) &&
            TIME_REGEX.test(s.endTime)
        )
        .slice(0, 12);

      if (!schedule.length) {
        throw new AiError(
          'AI_INVALID_RESPONSE',
          pending.length
            ? 'The AI returned an invalid schedule. Please try again.'
            : 'You have no pending tasks to plan.',
          pending.length ? 502 : 400
        );
      }

      res.status(200).json({
        success: true,
        schedule,
        summary: aiService.clampString(parsed.summary, 600),
        date,
        availableHours: availableHours || null,
        provider,
      });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/admin-insights — AI analysis of aggregate stats (admin only) */
  async adminInsights(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const period = typeof req.body.period === 'string' ? req.body.period.trim().slice(0, 40) : '';
    if (errors.length) return sendValidation(res, errors);

    try {
      const context = await loadAdminContext();
      const { systemPrompt, prompt } = aiService.buildInsightsPrompt({ context, period });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      const summary = parsed && typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
      if (summary.length < 10) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid insights response. Please try again.', 502);
      }

      res.status(200).json({
        success: true,
        insights: {
          summary: summary.slice(0, 2000),
          trends: aiService.clampString(parsed.trends, 1200),
          recommendations: (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
            .filter((r) => typeof r === 'string' && r.trim())
            .map((r) => r.trim().slice(0, 300))
            .slice(0, 5),
        },
        stats: context.stats, // real DB numbers for the UI to display alongside
        provider,
      });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/admin-report — structured report from real statistics (admin only) */
  async adminReport(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const reportType = ['daily', 'weekly', 'monthly'].includes(String(req.body.reportType))
      ? String(req.body.reportType)
      : 'weekly';
    const period = typeof req.body.period === 'string' ? req.body.period.trim().slice(0, 60) : '';

    try {
      const context = await loadAdminContext();
      const { systemPrompt, prompt } = aiService.buildReportPrompt({ context, period, reportType });
      const raw = await aiService.generateText({ provider, systemPrompt, prompt, json: true });
      const parsed = aiService.parseJsonResponse(raw);

      const overview = parsed && typeof parsed.overview === 'string' ? parsed.overview.trim() : '';
      if (overview.length < 10) {
        throw new AiError('AI_INVALID_RESPONSE', 'The AI returned an invalid report. Please try again.', 502);
      }

      res.status(200).json({
        success: true,
        report: {
          title: aiService.clampString(parsed.title, 200) || 'TaskFlow Activity Report',
          reportType,
          period: period || reportType,
          generatedAt: new Date().toISOString(),
          overview: overview.slice(0, 2000),
          highlights: (Array.isArray(parsed.highlights) ? parsed.highlights : [])
            .filter((h) => h && typeof h === 'object')
            .map((h) => ({
              label: aiService.clampString(h.label, 100),
              value: aiService.clampString(h.value, 200),
            }))
            .filter((h) => h.label)
            .slice(0, 8),
          analysis: aiService.clampString(parsed.analysis, 1500),
          recommendations: (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
            .filter((r) => typeof r === 'string' && r.trim())
            .map((r) => r.trim().slice(0, 300))
            .slice(0, 5),
          stats: context.stats,
        },
        provider,
      });
    } catch (error) {
      sendAiError(res, error);
    }
  },

  /** POST /api/ai/admin-assistant — admin chatbot over aggregate stats only (admin only) */
  async adminAssistant(req, res) {
    const provider = validateProvider(req, res);
    if (!provider) return;

    const errors = [];
    const message = validateMessage(req.body.message, errors);
    if (errors.length) return sendValidation(res, errors);

    try {
      const context = await loadAdminContext();
      const { systemPrompt, prompt } = aiService.buildAdminAssistantPrompt({
        context,
        message,
        history: sanitizeHistory(req.body.history),
      });

      const reply = await aiService.generateText({ provider, systemPrompt, prompt });
      res.status(200).json({ success: true, reply, provider });
    } catch (error) {
      sendAiError(res, error);
    }
  },
};

module.exports = aiController;
