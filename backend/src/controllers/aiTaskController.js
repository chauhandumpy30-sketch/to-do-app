const categoryModel = require('../models/categoryModel');
const taskModel = require('../models/taskModel');
const aiTaskService = require('../services/aiTaskService');
const geminiService = require('../services/geminiService');

const { AiError } = geminiService;

/** Translate AiError into a safe HTTP response; never leak keys or stack traces. */
function handleAiError(error, res) {
  if (error instanceof AiError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  console.error('[AI Tasks] Unexpected error:', error);
  return res.status(500).json({
    success: false,
    code: 'AI_INTERNAL_ERROR',
    message: 'Something went wrong while processing your request.',
  });
}

const aiTaskController = {
  /**
   * GET /api/ai-tasks/providers
   * Available AI providers + configuration status. Never exposes API keys.
   */
  async getProviders(req, res) {
    try {
      res.status(200).json({
        success: true,
        providers: geminiService.providerStatus(),
      });
    } catch (error) {
      handleAiError(error, res);
    }
  },

  /**
   * POST /api/ai-tasks/parse
   * Natural-language instruction → validated structured task previews.
   * Nothing is saved here — saving only happens via /confirm.
   */
  async parse(req, res) {
    try {
      const text = String(req.body.text || '').trim();
      const timezone = req.body.timezone;

      // User's real categories (server-side, from JWT identity — never from body)
      const categoryRows = await categoryModel.findByUserId(req.user.id);
      const existingCategories = categoryRows.map((c) => c.name);

      // Reference date/time resolved in the user's timezone
      const reference = aiTaskService.getReferenceDate(timezone);

      const { systemPrompt, prompt } = aiTaskService.buildParsePrompt({
        text,
        reference,
        existingCategories,
      });

      const raw = await geminiService.generateJson({ systemPrompt, prompt });
      const extraction = aiTaskService.parseModelOutput(raw);
      const result = aiTaskService.matchCategories(extraction, existingCategories);

      res.status(200).json({
        success: true,
        requires_clarification: result.requires_clarification,
        questions: result.questions,
        tasks: result.tasks,
        existing_categories: existingCategories,
        reference_date: reference.date,
      });
    } catch (error) {
      handleAiError(error, res);
    }
  },

  /**
   * POST /api/ai-tasks/confirm
   * User-approved task previews → strict backend validation → save to PostgreSQL
   * via the existing task creation logic (taskModel + categoryModel.findOrCreate).
   */
  async confirm(req, res) {
    try {
      const { tasks } = req.body;

      const { errors } = aiTaskService.validateConfirmedTasks(tasks);
      if (errors.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Validation failed',
          errors,
        });
      }

      const created = [];
      for (const t of tasks) {
        // Reuse existing category logic: matches by name (no duplicates),
        // creates only what the user explicitly confirmed.
        let categoryId = null;
        if (t.category && String(t.category).trim()) {
          const cat = await categoryModel.findOrCreate(req.user.id, String(t.category).trim());
          categoryId = cat.id;
        }

        const newTask = await taskModel.create({
          userId: req.user.id,
          categoryId,
          title: String(t.title).trim(),
          description: t.description ? String(t.description).trim() : '',
          status: t.status || 'Pending',
          priority: t.priority || 'Medium',
          dueDate: t.due_date || null,
          dueTime: t.due_time || null,
        });
        created.push(newTask);
      }

      res.status(201).json({
        success: true,
        message:
          created.length === 1
            ? `Task "${created[0].title}" created successfully!`
            : `${created.length} tasks created successfully!`,
        tasks: created,
      });
    } catch (error) {
      handleAiError(error, res);
    }
  },
};

module.exports = aiTaskController;
