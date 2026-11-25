/**
 * xAI Grok AI provider service.
 * Uses the official OpenAI Node SDK pointed at xAI's OpenAI-compatible API.
 *
 * Configuration (backend/.env):
 *   XAI_API_KEY - API key from https://console.x.ai
 *   XAI_MODEL   - optional model override (default: grok-4.7)
 */

const DEFAULT_MODEL = 'grok-4.7';
const BASE_URL = 'https://api.x.ai/v1';
const DEFAULT_TIMEOUT_MS = parseInt(process.env.AI_TIMEOUT_MS || '30000', 10);

let client = null;
let clientKey = null;

function getConfig() {
  const apiKey = (process.env.XAI_API_KEY || '').trim();
  const model = (process.env.XAI_MODEL || '').trim() || DEFAULT_MODEL;
  return { apiKey, model };
}

function isConfigured() {
  const { apiKey } = getConfig();
  return Boolean(apiKey) && !apiKey.startsWith('your_');
}

function getClient(apiKey) {
  if (!client || clientKey !== apiKey) {
    const OpenAI = require('openai');
    client = new OpenAI({
      apiKey,
      baseURL: BASE_URL,
      timeout: DEFAULT_TIMEOUT_MS,
      maxRetries: 1,
    });
    clientKey = apiKey;
  }
  return client;
}

function providerError(code, message, statusCode) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  err.provider = 'grok';
  return err;
}

function withTimeout(promise, timeoutMs, code, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(providerError(code, message, 504)), timeoutMs);
  });
  promise.catch(() => {});
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Generate a text (or JSON) response from Grok.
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
      'xAI Grok is not configured. Set XAI_API_KEY in the backend .env file.',
      503
    );
  }

  try {
    const openai = getClient(apiKey);
    const request = openai.chat.completions.create({
      model,
      messages: [
        ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
        { role: 'user', content: prompt },
      ],
      temperature: 0.4,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    });

    const response = await withTimeout(
      request,
      timeoutMs,
      'AI_TIMEOUT',
      `Grok request timed out after ${timeoutMs}ms.`
    );

    const text =
      response && response.choices && response.choices[0] && response.choices[0].message
        ? response.choices[0].message.content || ''
        : '';
    if (!text.trim()) {
      throw providerError('AI_EMPTY_RESPONSE', 'Grok returned an empty response. Please try again.', 502);
    }
    return text;
  } catch (error) {
    if (error.code) throw error; // already a structured provider error

    const status = error.status || error.statusCode;

    if (status === 401 || status === 403) {
      throw providerError('AI_INVALID_KEY', 'xAI rejected the API key. Check XAI_API_KEY.', 502);
    }
    if (status === 404 || (status === 400 && /model/i.test(String(error.message || '')))) {
      throw providerError(
        'AI_MODEL_ERROR',
        `Grok model "${getConfig().model}" is not available for this API key. Update XAI_MODEL in .env.`,
        502
      );
    }
    if (status === 429) {
      throw providerError(
        'AI_RATE_LIMITED',
        'xAI Grok rate limit reached. Try again shortly or switch provider.',
        429
      );
    }
    if (/timed out|timeout|ETIMEDOUT|ECONNRESET|fetch failed/i.test(String(error.message || ''))) {
      throw providerError('AI_TIMEOUT', 'Could not reach xAI Grok (network timeout).', 504);
    }

    console.warn('[Grok] Request failed:', error.message || error);
    throw providerError('AI_PROVIDER_ERROR', 'Grok failed to generate a response. Please try again.', 502);
  }
}

module.exports = { generate, isConfigured, provider: 'grok', DEFAULT_MODEL };
