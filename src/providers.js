// One function per provider, all returning { text, finish, usage: { input, output }, cost }.
//
// Every model runs with its provider's default settings: no temperature or other
// sampling parameters are sent (several current models reject them), and no
// reasoning settings are changed. Base URLs can be overridden with environment
// variables, which the tests use to point at a local mock server.

const DEFAULT_MAX_TOKENS = 16000;
const TIMEOUT_MS = 10 * 60 * 1000;
const UA = 'deprecationbench (+https://github.com/AnshumaanSinghh/deprecationbench)';

export class ProviderError extends Error {
  constructor(message, { status = null, retryable = false } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function env(name, fallback) {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}

function requireKey(name) {
  const key = env(name);
  if (!key) throw new ProviderError(`Set ${name} to run this provider.`);
  return key;
}

async function postJson(url, headers, body, signal) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  let res;
  let text;
  try {
    // The timeout covers the whole exchange, including reading the body.
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': UA, ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    text = await res.text();
  } catch (e) {
    throw new ProviderError(`network error: ${e.message}`, { retryable: true });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (!res.ok) {
    const retryable = res.status === 429 || res.status === 408 || res.status >= 500;
    const err = new ProviderError(`HTTP ${res.status}: ${text.slice(0, 300)}`, { status: res.status, retryable });
    err.retryAfter = Number(res.headers.get('retry-after')) || null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError(`invalid JSON from provider: ${text.slice(0, 200)}`, { retryable: true });
  }
}

function chatMessages(system, user) {
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

function fromChatCompletion(body) {
  if (body.error) throw new ProviderError(`provider error: ${JSON.stringify(body.error).slice(0, 300)}`, { retryable: true });
  const choice = body.choices?.[0];
  const content = choice?.message?.content;
  const text = Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : (content ?? '');
  return {
    text,
    finish: choice?.finish_reason ?? choice?.native_finish_reason ?? null,
    usage: { input: body.usage?.prompt_tokens ?? null, output: body.usage?.completion_tokens ?? null },
    cost: typeof body.usage?.cost === 'number' ? body.usage.cost : null,
  };
}

export const PROVIDERS = {
  /** OpenRouter: one key for every vendor's models. */
  async openrouter({ model, system, user, maxTokens = DEFAULT_MAX_TOKENS, signal }) {
    const key = requireKey('OPENROUTER_API_KEY');
    const body = await postJson(
      `${env('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1')}/chat/completions`,
      { authorization: `Bearer ${key}`, 'http-referer': 'https://github.com/AnshumaanSinghh/deprecationbench', 'x-title': 'DeprecationBench' },
      { model, messages: chatMessages(system, user), max_tokens: maxTokens, usage: { include: true } },
      signal,
    );
    return fromChatCompletion(body);
  },

  async openai({ model, system, user, maxTokens = DEFAULT_MAX_TOKENS, signal }) {
    const key = requireKey('OPENAI_API_KEY');
    const body = await postJson(
      `${env('OPENAI_BASE_URL', 'https://api.openai.com/v1')}/chat/completions`,
      { authorization: `Bearer ${key}` },
      { model, messages: chatMessages(system, user), max_completion_tokens: maxTokens },
      signal,
    );
    return fromChatCompletion(body);
  },

  /** Any other OpenAI-compatible endpoint (Groq, DeepSeek, Mistral, a local server...). */
  async compatible({ model, system, user, maxTokens = DEFAULT_MAX_TOKENS, signal }) {
    const base = env('COMPATIBLE_BASE_URL');
    if (!base) throw new ProviderError('Set COMPATIBLE_BASE_URL (and COMPATIBLE_API_KEY if it needs one).');
    const key = env('COMPATIBLE_API_KEY');
    const body = await postJson(`${base.replace(/\/$/, '')}/chat/completions`, key ? { authorization: `Bearer ${key}` } : {}, { model, messages: chatMessages(system, user), max_tokens: maxTokens }, signal);
    return fromChatCompletion(body);
  },

  async anthropic({ model, system, user, maxTokens = DEFAULT_MAX_TOKENS, signal }) {
    const key = requireKey('ANTHROPIC_API_KEY');
    const body = await postJson(
      `${env('ANTHROPIC_BASE_URL', 'https://api.anthropic.com')}/v1/messages`,
      { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] },
      signal,
    );
    const text = (body.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    return {
      text,
      finish: body.stop_reason ?? null,
      usage: { input: body.usage?.input_tokens ?? null, output: body.usage?.output_tokens ?? null },
      cost: null,
    };
  },

  async google({ model, system, user, maxTokens = DEFAULT_MAX_TOKENS, signal }) {
    const key = requireKey('GEMINI_API_KEY');
    const body = await postJson(
      `${env('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta')}/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': key },
      { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: maxTokens } },
      signal,
    );
    const cand = body.candidates?.[0];
    const text = (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
    return {
      text,
      finish: cand?.finishReason ?? body.promptFeedback?.blockReason ?? null,
      usage: { input: body.usageMetadata?.promptTokenCount ?? null, output: (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0) || null },
      cost: null,
    };
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Call a model with retries for rate limits, timeouts and server errors. */
export async function callModel(provider, args, { attempts = 5, baseDelayMs = 2000 } = {}) {
  const fn = PROVIDERS[provider];
  if (!fn) throw new ProviderError(`Unknown provider "${provider}". Use one of: ${Object.keys(PROVIDERS).join(', ')}`);
  for (let i = 1; ; i++) {
    try {
      return await fn(args);
    } catch (e) {
      if (!(e instanceof ProviderError) || !e.retryable || i >= attempts) throw e;
      const wait = e.retryAfter ? e.retryAfter * 1000 : baseDelayMs * 2 ** (i - 1);
      await sleep(Math.min(wait, 60_000));
    }
  }
}
