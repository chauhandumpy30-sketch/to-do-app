/**
 * Google Gemini AI provider service.
 * Uses the official @google/genai SDK.
 *
 * Configuration (backend/.env):
 *   GEMINI_API_KEY  - API key from https://aistudio.google.com/apikey
 *   GEMINI_MODEL    - optional model override (default: gemini-3.5-flash-lite)
 *
 * Resilience: if the preferred model is overloaded (503), retired (404) or
 * rate limited (429), the service automatically retries and falls back to
 * the next healthy model in FALLBACK_MODELS.
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// Tried in order after the preferred model when it is unavailable.
const FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
const RETRYABLE_STATUSES = [429, 500, 503, 504];
const DEFAULT_TIMEOUT_MS = parseInt(process.env.AI_TIMEOUT_MS || '30000', 10);

let client = null;
let clientKey = null;

function getConfig() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || '').trim() || DEFAULT_MODEL;
  return { apiKey, model };
}

/** Ordered, de-duplicated list of models to try for this request. */
function modelChain(preferred) {
  return [preferred, ...FALLBACK_MODELS].filter(
    (m, i, arr) => m && arr.indexOf(m) === i
  );
}

function isConfigured() {
  const { apiKey } = getConfig();
  return Boolean(apiKey) && !apiKey.startsWith('your_');
}

function getClient(apiKey) {
  // Reinitialize only when the key changes (e.g. .env reload in dev)
  if (!client || clientKey !== apiKey) {
    const { GoogleGenAI } = require('@google/genai');
    client = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: DEFAULT_TIMEOUT_MS },
    });
    clientKey = apiKey;
  }
  return client;
}

function providerError(code, message, statusCode) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  err.provider = 'gemini';
  return err;
}

function withTimeout(promise, timeoutMs, code, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(providerError(code, message, 504)), timeoutMs);
  });
  // If the timeout wins, swallow any later rejection of the original promise
  promise.catch(() => {});
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Generate a text (or JSON) response from Gemini.
 *
 * @param {Object} options
 * @param {string} options.systemPrompt - System instructions
 * @param {string} options.prompt - User prompt
 * @param {boolean} [options.json] - Request a JSON-formatted response
 * @param {number} [options.timeoutMs]
 * @returns {Promise<string>} raw text from the model
 */
async function generate({ systemPrompt, prompt, json = false, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const { apiKey, model } = getConfig();

  if (!isConfigured()) {
    throw providerError(
      'AI_NOT_CONFIGURED',
      'Google Gemini is not configured. Set GEMINI_API_KEY in the backend .env file.',
      503
    );
  }

  const chain = modelChain(model);
  let lastError = null;

  for (let i = 0; i < chain.length; i++) {
    const candidate = chain[i];
    const isLastModel = i === chain.length - 1;

    // One retry per model for transient errors (503 high demand, 429, 5xx)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await attemptGenerate(apiKey, candidate, { systemPrompt, prompt, json, timeoutMs });
      } catch (error) {
        lastError = error;
        // Fail fast on non-retryable errors (bad key, misconfiguration)
        const fallbackEligible =
          RETRYABLE_STATUSES.includes(error.providerStatus) ||
          error.code === 'AI_TIMEOUT' ||
          error.code === 'AI_MODEL_UNAVAILABLE' ||
          error.code === 'AI_EMPTY_RESPONSE';
        if (!fallbackEligible) throw error;

        const retryable =
          RETRYABLE_STATUSES.includes(error.providerStatus) ||
          error.code === 'AI_TIMEOUT';

        if (!retryable || !isLastModel || attempt === 1) break;

        // Small backoff before the final retry on the last model
        await new Promise((r) => setTimeout(r, 750));
      }
    }

    // Model unavailable (503/404) or rate limited → log and try the next one
    if (!isLastModel) {
      console.warn(
        `[Gemini] Model "${candidate}" unavailable (${lastError.code}), falling back to "${chain[i + 1]}"`
      );
    }
  }

  // All models exhausted — present one friendly, actionable error
  if (lastError && lastError.code === 'AI_PROVIDER_BUSY') {
    throw providerError(
      'AI_PROVIDER_BUSY',
      'Google Gemini is temporarily busy. Please try again in a moment, or switch provider.',
      503
    );
  }
  throw lastError || providerError('AI_PROVIDER_ERROR', 'Google Gemini failed to generate a response. Please try again.', 502);
}

/** Single attempt against a specific model. Throws structured provider errors. */
async function attemptGenerate(apiKey, model, { systemPrompt, prompt, json, timeoutMs }) {
  let request;
  try {
    const ai = getClient(apiKey);
    request = ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
        ...(json ? { responseMimeType: 'application/json' } : {}),
        temperature: 0.4,
      },
    });

    // Enforce our own timeout on top of the SDK httpOptions timeout
    const response = await withTimeout(
      request,
      timeoutMs,
      'AI_TIMEOUT',
      `Gemini request timed out after ${timeoutMs}ms.`
    );

    const text = response && typeof response.text === 'string' ? response.text : '';
    if (!text.trim()) {
      throw providerError('AI_EMPTY_RESPONSE', 'Gemini returned an empty response. Please try again.', 502);
    }
    return text;
  } catch (error) {
    if (error.code) throw error; // already a structured provider error

    const status = error.status || error.statusCode || error.$metadata?.httpStatusCode;
    const raw = String(error.message || error);

    if (status === 400 && /api key|API_KEY_INVALID/i.test(raw)) {
      throw providerError('AI_INVALID_KEY', 'The configured Google Gemini API key is invalid.', 502);
    }
    if (status === 401 || status === 403) {
      throw providerError('AI_INVALID_KEY', 'Google Gemini rejected the API key. Check GEMINI_API_KEY.', 502);
    }
    if (status === 429) {
      const err = providerError(
        'AI_RATE_LIMITED',
        'Google Gemini rate limit reached. Try again shortly or switch provider.',
        429
      );
      err.providerStatus = 429;
      throw err;
    }
    if (status === 404) {
      // Model retired/renamed — signal fallback to the next candidate
      const err = providerError('AI_MODEL_UNAVAILABLE', `Gemini model "${model}" is not available.`, 502);
      err.providerStatus = 404;
      console.warn(`[Gemini] Model "${model}" not available (404): ${raw.slice(0, 160)}`);
      throw err;
    }
    if (RETRYABLE_STATUSES.includes(status)) {
      // Overloaded / server error — retryable, and fallback-eligible
      const err = providerError(
        'AI_PROVIDER_BUSY',
        'Google Gemini is temporarily busy. Trying again...',
        503
      );
      err.providerStatus = status;
      console.warn(`[Gemini] Model "${model}" busy (${status}): ${raw.slice(0, 160)}`);
      throw err;
    }
    if (/fetch failed|ETIMEDOUT|ECONNRESET|network/i.test(raw)) {
      const err = providerError('AI_TIMEOUT', 'Could not reach Google Gemini (network timeout).', 504);
      err.providerStatus = 504;
      throw err;
    }

    console.warn('[Gemini] Request failed:', raw);
    throw providerError('AI_PROVIDER_ERROR', 'Google Gemini failed to generate a response. Please try again.', 502);
  }
}

module.exports = { generate, isConfigured, provider: 'gemini', DEFAULT_MODEL };
