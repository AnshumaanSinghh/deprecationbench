import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callModel, ProviderError, PROVIDERS } from '../src/providers.js';
import { chatCompletion, startMock } from './mock-server.js';

const args = { model: 'm', system: 'SYS', user: 'USER', maxTokens: 900 };

function withEnv(vars, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(vars)) {
    saved[k] = process.env[k];
    if (v == null) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v == null) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test('openrouter: request shape, no sampling parameters, cost read from usage', async () => {
  const mock = await startMock(() => ({ body: chatCompletion('```js\nok\n```', { cost: 0.0012 }) }));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k1', OPENROUTER_BASE_URL: `${mock.base}/api/v1` }, async () => {
      const r = await PROVIDERS.openrouter(args);
      assert.equal(r.text, '```js\nok\n```');
      assert.equal(r.finish, 'stop');
      assert.deepEqual(r.usage, { input: 120, output: 80 });
      assert.equal(r.cost, 0.0012);
      const req = mock.requests[0];
      assert.equal(req.url, '/api/v1/chat/completions');
      assert.equal(req.headers.authorization, 'Bearer k1');
      assert.equal(req.headers['x-title'], 'DeprecationBench');
      assert.deepEqual(req.body.messages, [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'USER' },
      ]);
      assert.equal(req.body.max_tokens, 900);
      assert.equal(req.body.temperature, undefined);
      assert.equal(req.body.top_p, undefined);
    });
  } finally {
    await mock.close();
  }
});

test('openai: uses max_completion_tokens', async () => {
  const mock = await startMock(() => ({ body: chatCompletion('hi') }));
  try {
    await withEnv({ OPENAI_API_KEY: 'k2', OPENAI_BASE_URL: `${mock.base}/v1` }, async () => {
      const r = await PROVIDERS.openai(args);
      assert.equal(r.text, 'hi');
      assert.equal(mock.requests[0].body.max_completion_tokens, 900);
      assert.equal(mock.requests[0].body.max_tokens, undefined);
    });
  } finally {
    await mock.close();
  }
});

test('anthropic: messages API shape, text blocks joined, thinking blocks ignored', async () => {
  const mock = await startMock(() => ({
    body: {
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: 'part one ' },
        { type: 'text', text: 'part two' },
      ],
      stop_reason: 'end_turn',
      usage: { input_tokens: 50, output_tokens: 20 },
    },
  }));
  try {
    await withEnv({ ANTHROPIC_API_KEY: 'k3', ANTHROPIC_BASE_URL: mock.base }, async () => {
      const r = await PROVIDERS.anthropic(args);
      assert.equal(r.text, 'part one part two');
      assert.equal(r.finish, 'end_turn');
      const req = mock.requests[0];
      assert.equal(req.url, '/v1/messages');
      assert.equal(req.headers['x-api-key'], 'k3');
      assert.equal(req.headers['anthropic-version'], '2023-06-01');
      assert.equal(req.body.system, 'SYS');
      assert.deepEqual(req.body.messages, [{ role: 'user', content: 'USER' }]);
      assert.equal(req.body.temperature, undefined);
      assert.equal(req.body.thinking, undefined);
    });
  } finally {
    await mock.close();
  }
});

test('google: generateContent shape, thought parts skipped', async () => {
  const mock = await startMock(() => ({
    body: {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'thinking...', thought: true }, { text: 'answer' }] } }],
      usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
    },
  }));
  try {
    await withEnv({ GEMINI_API_KEY: 'k4', GEMINI_BASE_URL: `${mock.base}/v1beta` }, async () => {
      const r = await PROVIDERS.google({ ...args, model: 'gemini-x' });
      assert.equal(r.text, 'answer');
      assert.deepEqual(r.usage, { input: 30, output: 15 });
      const req = mock.requests[0];
      assert.equal(req.url, '/v1beta/models/gemini-x:generateContent');
      assert.equal(req.headers['x-goog-api-key'], 'k4');
      assert.equal(req.body.systemInstruction.parts[0].text, 'SYS');
      assert.equal(req.body.generationConfig.maxOutputTokens, 900);
    });
  } finally {
    await mock.close();
  }
});

test('compatible: custom base URL, key optional', async () => {
  const mock = await startMock(() => ({ body: chatCompletion('x') }));
  try {
    await withEnv({ COMPATIBLE_BASE_URL: `${mock.base}/v1/`, COMPATIBLE_API_KEY: null }, async () => {
      const r = await PROVIDERS.compatible(args);
      assert.equal(r.text, 'x');
      assert.equal(mock.requests[0].url, '/v1/chat/completions');
      assert.equal(mock.requests[0].headers.authorization, undefined);
    });
  } finally {
    await mock.close();
  }
});

test('callModel retries rate limits and server errors, then succeeds', async () => {
  const mock = await startMock((_req, all) => (all.length < 3 ? { status: all.length === 1 ? 429 : 503, body: { error: 'busy' } } : { body: chatCompletion('third time') }));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k', OPENROUTER_BASE_URL: mock.base }, async () => {
      const r = await callModel('openrouter', args, { baseDelayMs: 5 });
      assert.equal(r.text, 'third time');
      assert.equal(mock.requests.length, 3);
    });
  } finally {
    await mock.close();
  }
});

test('callModel does not retry a 400, and stops after the attempt limit', async () => {
  const bad = await startMock(() => ({ status: 400, body: { error: 'bad model' } }));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k', OPENROUTER_BASE_URL: bad.base }, async () => {
      await assert.rejects(callModel('openrouter', args, { baseDelayMs: 5 }), (e) => e instanceof ProviderError && e.status === 400);
      assert.equal(bad.requests.length, 1);
    });
  } finally {
    await bad.close();
  }
  const busy = await startMock(() => ({ status: 500, body: 'oops' }));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k', OPENROUTER_BASE_URL: busy.base }, async () => {
      await assert.rejects(callModel('openrouter', args, { attempts: 3, baseDelayMs: 2 }), /HTTP 500/);
      assert.equal(busy.requests.length, 3);
    });
  } finally {
    await busy.close();
  }
});

test('missing keys and unknown providers give clear errors', async () => {
  await withEnv({ OPENROUTER_API_KEY: null }, async () => {
    await assert.rejects(PROVIDERS.openrouter(args), /Set OPENROUTER_API_KEY/);
  });
  await assert.rejects(callModel('nope', args), /Unknown provider/);
});

test('an error object inside a 200 response is retried, not treated as an empty answer', async () => {
  const mock = await startMock((_r, all) => (all.length === 1 ? { body: { error: { message: 'upstream failed' } } } : { body: chatCompletion('fine') }));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k', OPENROUTER_BASE_URL: mock.base }, async () => {
      const r = await callModel('openrouter', args, { baseDelayMs: 2 });
      assert.equal(r.text, 'fine');
    });
  } finally {
    await mock.close();
  }
});

test('a stalled response body times out and a dropped body is retried', async () => {
  const http = await import('node:http');
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls++;
    req.resume();
    req.on('end', () => {
      if (calls === 1) {
        // Headers, part of the body, then the connection drops.
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"choices":');
        setTimeout(() => res.destroy(), 20);
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(chatCompletion('after a retry')));
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await withEnv({ OPENROUTER_API_KEY: 'k', OPENROUTER_BASE_URL: `http://127.0.0.1:${server.address().port}` }, async () => {
      const r = await callModel('openrouter', args, { baseDelayMs: 2 });
      assert.equal(r.text, 'after a retry');
      assert.equal(calls, 2);
    });
  } finally {
    await new Promise((r) => server.close(r));
  }
});
