/**
 * Reusable Google Gemini service (official @google/genai SDK).
 *
 * - The API key NEVER leaves the backend: it is read from environment only
 *   (GEMINI_API_KEY). It is never accepted from a request body or query string.
 * - Controllers depend only on generateJson()/generateText(), so another
 *   provider can be slotted in later without touching the task workflow.
 * - All failures surface as AiError with an HTTP-safe status/code so the
 *   controller can respond gracefully instead of crashing the server.
 */

class AiError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = 'AiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

let cachedClient = null;
let cachedKey = null;

function getConfig() {
  return {
    apiKey: (process.env.GEMINI_API_KEY || '').trim(),
    model: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
    timeoutMs: parseInt(process.env.AI_TIMEOUT_MS || '30000', 10) || 30000,
  };
}

function getClient() {
  const { apiKey } = getConfig();
  if (!apiKey) {
    throw new AiError(
      503,
      'AI_NOT_CONFIGURED',
      'AI is not configured on this server. Set GEMINI_API_KEY in the backend environment.'
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    const { GoogleGenAI } = require('@google/genai');
    cachedClient = new GoogleGenAI({ apiKey });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new AiError(504, 'AI_TIMEOUT', 'The AI request timed out. Please try again.')),
      ms
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Map low-level SDK/network errors to safe, user-facing AiErrors. */
function mapProviderError(err) {
  if (err instanceof AiError) return err;
  const msg = String(err && err.message ? err.message : err);
  const lower = msg.toLowerCase();

  if (
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('unauthenticated') ||
    lower.includes('permission denied')
  ) {
    return new AiError(503, 'AI_AUTH_FAILED', 'The AI provider rejected the configured API key.');
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    return new AiError(503, 'AI_RATE_LIMITED', 'The AI provider is rate-limited right now. Please try again shortly.');
  }
  if (
    lower.includes('503') || lower.includes('overloaded') || lower.includes('unavailable') ||
    lower.includes('502') || lower.includes('500') || lower.includes('internal error') ||
    lower.includes('fetch failed') || lower.includes('econnrefused') || lower.includes('network')
  ) {
    return new AiError(503, 'AI_UNAVAILABLE', 'The AI provider is temporarily unavailable. Please try again shortly.');
  }
  if (lower.includes('400') || lower.includes('invalid_argument') || lower.includes('not found') || lower.includes('404')) {
    return new AiError(503, 'AI_BAD_REQUEST', 'The AI provider rejected the request configuration.');
  }
  console.error('[Gemini] Unmapped provider error:', msg);
  return new AiError(502, 'AI_ERROR', 'The AI request failed unexpectedly. Please try again.');
}

function extractText(res) {
  // @google/genai exposes `text` as a getter; support both shapes defensively.
  const text = typeof res?.text === 'function' ? res.text() : res?.text;
  return typeof text === 'string' ? text.trim() : '';
}

// Transient provider failures worth one quick retry (overload / quota blips).
const RETRYABLE_CODES = new Set(['AI_UNAVAILABLE', 'AI_RATE_LIMITED', 'AI_TIMEOUT']);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateJson({ systemPrompt, prompt, temperature = 0.2, maxOutputTokens = 4096 }) {
  const { model, timeoutMs } = getConfig();
  const client = getClient();

  const attempts = 2;
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await withTimeout(
        client.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: 'application/json',
            temperature,
            maxOutputTokens,
          },
        }),
        timeoutMs
      );

      const text = extractText(res);
      if (!text) {
        throw new AiError(502, 'AI_EMPTY_RESPONSE', 'The AI returned an empty response. Please try again.');
      }
      return text;
    } catch (err) {
      lastError = mapProviderError(err);
      // Never retry auth/config problems — fail fast with a clear message.
      if (!RETRYABLE_CODES.has(lastError.code) || attempt === attempts) {
        throw lastError;
      }
      await delay(1200);
    }
  }

  throw lastError;
}

async function generateText({ systemPrompt, prompt, temperature = 0.7 }) {
  return generateJson({ systemPrompt, prompt, temperature, maxOutputTokens: 2048 });
}

function isConfigured() {
  return Boolean(getConfig().apiKey);
}

/** Status for the /providers endpoint — NEVER exposes the key itself. */
function providerStatus() {
  const { model } = getConfig();
  return [
    {
      id: 'gemini',
      name: 'Google Gemini',
      configured: isConfigured(),
      model: isConfigured() ? model : null,
    },
  ];
}

module.exports = {
  AiError,
  isConfigured,
  providerStatus,
  generateJson,
  generateText,
};
