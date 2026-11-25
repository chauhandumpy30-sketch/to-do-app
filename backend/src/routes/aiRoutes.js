/**
 * AI feature routes — mounted at /api/ai (see app.js).
 *
 * All routes require authentication. Admin routes additionally require the admin role.
 * The authenticated user ID always comes from the JWT (req.user.id), never from the body.
 */

const express = require('express');
const router = express.Router();
const aiController = require('../controllers/aiController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { requireAdmin } = require('../middleware/roleMiddleware');
const { aiRateLimit } = require('../middleware/rateLimitMiddleware');

router.use(authenticateToken);

// Ensure req.body exists even when a client omits the JSON body
router.use((req, res, next) => {
  if (!req.body || typeof req.body !== 'object') req.body = {};
  next();
});

router.use(aiRateLimit());

// Provider status (safe: only configured true/false, never keys)
router.get('/status', aiController.getStatus);

// User AI features
router.post('/assistant', aiController.assistant);
router.post('/task-breakdown', aiController.taskBreakdown);
router.post('/task-priority', aiController.taskPriority);
router.post('/task-description', aiController.taskDescription);
router.post('/daily-plan', aiController.dailyPlan);

// Admin AI features — authentication + admin role required
router.use(requireAdmin);
router.post('/admin-insights', aiController.adminInsights);
router.post('/admin-report', aiController.adminReport);
router.post('/admin-assistant', aiController.adminAssistant);

module.exports = router;
