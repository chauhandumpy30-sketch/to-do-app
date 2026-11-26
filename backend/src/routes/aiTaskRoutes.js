const express = require('express');
const router = express.Router();
const aiTaskController = require('../controllers/aiTaskController');
const { authenticateToken } = require('../middleware/authMiddleware');
const { validateAiParse, validateAiConfirm } = require('../middleware/validationMiddleware');
const { createRateLimit, requestSizeGuard } = require('../middleware/rateLimitMiddleware');

// All AI task endpoints require JWT authentication.
// User identity always comes from the token (req.user), never from the body.
router.use(authenticateToken);

const parseLimit = createRateLimit({
  windowMs: 60000,
  max: 10,
  message: 'Too many AI parse requests. Please wait a moment and try again.',
});
const confirmLimit = createRateLimit({
  windowMs: 60000,
  max: 20,
  message: 'Too many save requests. Please wait a moment and try again.',
});

// 1. Provider status (no keys exposed)
router.get('/providers', aiTaskController.getProviders);

// 2. Parse natural-language input → structured previews (nothing saved)
// Order: size guard → validation (cheap) → rate limit → controller
router.post(
  '/parse',
  requestSizeGuard(16 * 1024), // 16 KB is plenty for an instruction
  validateAiParse,
  parseLimit,
  aiTaskController.parse
);

// 3. Confirm user-approved previews → validate → save to PostgreSQL
router.post(
  '/confirm',
  requestSizeGuard(64 * 1024),
  validateAiConfirm,
  confirmLimit,
  aiTaskController.confirm
);

module.exports = router;
