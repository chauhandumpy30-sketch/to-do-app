const validateRegister = (req, res, next) => {
  const { email, password, fullName } = req.body;
  const errors = [];

  if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
    errors.push('Full name is required and must be at least 2 characters.');
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
    errors.push('A valid email address is required.');
  }

  if (!password || typeof password !== 'string' || password.length < 6) {
    errors.push('Password must be at least 6 characters long.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors,
    });
  }

  next();
};

const validateLogin = (req, res, next) => {
  const { email, password } = req.body;
  const errors = [];

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
    errors.push('A valid email address is required.');
  }

  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors,
    });
  }

  next();
};

const validateTask = (req, res, next) => {
  const { title, priority, status } = req.body;
  const errors = [];

  if (!title || typeof title !== 'string' || title.trim().length < 2) {
    errors.push('Task title is required and must be at least 2 characters.');
  }

  const validPriorities = ['Low', 'Medium', 'High'];
  if (priority && !validPriorities.includes(priority)) {
    errors.push(`Priority must be one of: ${validPriorities.join(', ')}`);
  }

  const validStatuses = ['Pending', 'In Progress', 'Completed'];
  if (status && !validStatuses.includes(status)) {
    errors.push(`Status must be one of: ${validStatuses.join(', ')}`);
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors,
    });
  }

  next();
};

const validateCategory = (req, res, next) => {
  const { name } = req.body;
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Category name is required.',
    });
  }
  next();
};

const validateProfile = (req, res, next) => {
  const { fullName, email } = req.body;
  const errors = [];

  if (fullName !== undefined && (typeof fullName !== 'string' || fullName.trim().length < 2)) {
    errors.push('Full name must be at least 2 characters.');
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (email !== undefined && (typeof email !== 'string' || !emailRegex.test(email.trim()))) {
    errors.push('A valid email address is required.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors,
    });
  }

  next();
};

/* ------------------------- AI Smart Task Creator ------------------------- */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRealDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

const validateAiParse = (req, res, next) => {
  const { text, timezone } = req.body;
  const errors = [];

  if (!text || typeof text !== 'string' || text.trim().length < 3) {
    errors.push('Please describe the task(s) you want to create (at least 3 characters).');
  } else if (text.trim().length > 2000) {
    errors.push('Instruction is too long (max 2000 characters).');
  }

  if (timezone !== undefined && timezone !== null && timezone !== '') {
    if (typeof timezone !== 'string' || timezone.length > 64) {
      errors.push('Invalid timezone.');
    } else {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      } catch {
        errors.push('Invalid timezone.');
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ success: false, message: 'Validation failed', errors });
  }
  next();
};

const validateAiConfirm = (req, res, next) => {
  const { tasks } = req.body;
  const errors = [];
  const validPriorities = ['Low', 'Medium', 'High'];
  const validStatuses = ['Pending', 'In Progress', 'Completed'];

  if (!Array.isArray(tasks) || tasks.length === 0) {
    errors.push('No tasks provided to save.');
  } else if (tasks.length > 20) {
    errors.push('Too many tasks in one request (max 20).');
  } else {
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
      if (t.priority !== undefined && t.priority !== null && t.priority !== '' && !validPriorities.includes(t.priority)) {
        errors.push(`${label}: priority must be one of ${validPriorities.join(', ')}.`);
      }
      if (t.status !== undefined && t.status !== null && t.status !== '' && !validStatuses.includes(t.status)) {
        errors.push(`${label}: status must be one of ${validStatuses.join(', ')}.`);
      }
      if (t.due_date !== undefined && t.due_date !== null && t.due_date !== '' && !isRealDate(String(t.due_date))) {
        errors.push(`${label}: due date must be a valid YYYY-MM-DD date.`);
      }
      if (t.due_time !== undefined && t.due_time !== null && t.due_time !== '' && !TIME_RE.test(String(t.due_time))) {
        errors.push(`${label}: due time must be a valid HH:MM time.`);
      }
      if (t.category !== undefined && t.category !== null && t.category !== '') {
        if (typeof t.category !== 'string' || t.category.trim().length < 1 || t.category.trim().length > 100) {
          errors.push(`${label}: category must be 1-100 characters.`);
        }
      }
    });
  }

  if (errors.length > 0) {
    return res.status(400).json({ success: false, message: 'Validation failed', errors });
  }
  next();
};

module.exports = {
  validateRegister,
  validateLogin,
  validateTask,
  validateCategory,
  validateProfile,
  validateAiParse,
  validateAiConfirm,
};
