#!/usr/bin/env node
// Run the benchmark: ask each model every task, and save each answer in results/raw/.
//
//   npm run estimate                         # cost estimate for the default models, no model calls
//   OPENROUTER_API_KEY=... npm run bench     # run every model in models.json
//   npm run bench -- --models anthropic/claude-haiku-5.5,openai/gpt-6-luna --tasks react-router,pandas
//
// Options:
//   --models a,b       model ids from models.json (default: all of them)
//   --tasks a,b        libraries or library/task keys (default: all tasks)
//   --samples N        answers per task (default 1)
//   --concurrency N    requests in flight at once (default 6)
//   --max-tokens N     output limit per answer (default 16000)
//   --retry-errors     ask again where the last attempt failed
//   --dry-run          print the cost estimate and stop
//
// Answers already on disk for the same prompt are reused, so an interrupted run resumes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callModel } from '../src/providers.js';
import { buildMessages, promptHash } from '../src/prompt.js';
import { gradeAll, rawPath, readRaw } from '../src/results.js';
import { loadTasks } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const list = (v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : null);

const modelList = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const wantModels = list(arg('models'));
const wantTasks = list(arg('tasks'));
const SAMPLES = Math.max(1, Number(arg('samples', 1)));
const CONCURRENCY = Math.max(1, Number(arg('concurrency', 6)));
const MAX_TOKENS = Math.max(256, Number(arg('max-tokens', 16000)));
const RETRY_ERRORS = args.includes('--retry-errors');
const DRY = args.includes('--dry-run');

const models = wantModels ? modelList.models.filter((m) => wantModels.includes(m.id)) : modelList.models;
if (wantModels) {
  const unknown = wantModels.filter((id) => !modelList.models.some((m) => m.id === id));
  if (unknown.length) {
    console.error(`Not in models.json: ${unknown.join(', ')}. Add them there first (id, label, vendor, provider).`);
    process.exit(1);
  }
}
const { tasks: allTasks } = loadTasks(ROOT);
const tasks = wantTasks ? allTasks.filter((t) => wantTasks.includes(t.lib.library) || wantTasks.includes(t.key)) : allTasks;
if (tasks.length === 0) {
  console.error('No tasks match --tasks.');
  process.exit(1);
}

// Rough token counts: ~4 characters per token. Output allowance covers the code plus hidden reasoning.
const EST_OUTPUT_TOKENS = 1500;
const estInput = (t) => {
  const { system, user } = buildMessages(t.lib, t);
  return Math.ceil((system.length + user.length) / 4) + 10;
};

async function openRouterPrices() {
  try {
    const base = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/models`, { headers: { 'user-agent': 'deprecationbench' } });
    if (!res.ok) return new Map();
    const body = await res.json();
    return new Map(body.data.map((m) => [m.id, { input: Number(m.pricing?.prompt) || 0, output: Number(m.pricing?.completion) || 0 }]));
  } catch {
    return new Map();
  }
}

function pending(model) {
  const jobs = [];
  for (const t of tasks) {
    const hash = promptHash(t.lib, t);
    for (let s = 1; s <= SAMPLES; s++) {
      const raw = readRaw(rawPath(ROOT, model.id, t, s));
      if (raw && raw.promptHash === hash && (!raw.error || !RETRY_ERRORS)) continue;
      jobs.push({ model, task: t, sample: s, hash });
    }
  }
  return jobs;
}

async function estimate(jobsByModel) {
  const prices = await openRouterPrices();
  let total = 0;
  let unknown = 0;
  console.log(`${tasks.length} tasks × ${SAMPLES} sample(s); about ${EST_OUTPUT_TOKENS} output tokens per answer (code plus reasoning).\n`);
  for (const [model, jobs] of jobsByModel) {
    const inTok = jobs.reduce((a, j) => a + estInput(j.task), 0);
    const outTok = jobs.length * EST_OUTPUT_TOKENS;
    const p = model.provider === 'openrouter' ? prices.get(model.id) : null;
    if (p) {
      const usd = inTok * p.input + outTok * p.output;
      total += usd;
      console.log(`${model.label.padEnd(24)} ${String(jobs.length).padStart(4)} requests  ~$${usd.toFixed(2)}`);
    } else {
      unknown++;
      console.log(`${model.label.padEnd(24)} ${String(jobs.length).padStart(4)} requests  (price unknown${model.provider === 'openrouter' ? ': not in the OpenRouter list' : ''})`);
    }
  }
  console.log(`\nEstimated total: ~$${total.toFixed(2)}${unknown ? ` plus ${unknown} model(s) without a price` : ''}. Reasoning-heavy models can use several times more output tokens.`);
}

async function main() {
  const jobsByModel = models.map((m) => [m, pending(m)]);
  const all = jobsByModel.flatMap(([, j]) => j);
  if (DRY) {
    await estimate(jobsByModel);
    return;
  }
  console.log(`${models.length} model(s), ${tasks.length} task(s), ${SAMPLES} sample(s): ${all.length} request(s) to make.`);
  // Interleave models so one slow provider does not hold up the rest.
  const queue = [];
  for (let i = 0; queue.length < all.length; i++) for (const [, jobs] of jobsByModel) if (jobs[i]) queue.push(jobs[i]);
  let next = 0;
  let done = 0;
  let failed = 0;
  let stop = false;
  process.on('SIGINT', () => {
    if (stop) process.exit(130); // a second Ctrl-C stops at once
    stop = true;
    console.log('\nStopping after the requests in flight (Ctrl-C again to quit now). Run the same command again to continue.');
  });
  async function lane() {
    while (!stop && next < queue.length) {
      const job = queue[next++];
      const { system, user } = buildMessages(job.task.lib, job.task);
      const file = rawPath(ROOT, job.model.id, job.task, job.sample);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const t0 = Date.now();
      const record = { model: job.model.id, provider: job.model.provider, task: job.task.key, sample: job.sample, promptHash: job.hash, at: new Date().toISOString() };
      try {
        const r = await callModel(job.model.provider, { model: job.model.id, system, user, maxTokens: MAX_TOKENS });
        Object.assign(record, { ms: Date.now() - t0, text: r.text, finish: r.finish, usage: r.usage, cost: r.cost });
      } catch (e) {
        failed++;
        Object.assign(record, { ms: Date.now() - t0, error: String(e.message ?? e).slice(0, 500) });
        if (/^Set [A-Z_]+/.test(record.error)) {
          console.error(record.error);
          stop = true;
          return;
        }
      }
      fs.writeFileSync(file, `${JSON.stringify(record, null, 1)}\n`);
      done++;
      if (done % 10 === 0 || record.error) {
        console.log(`[${done}/${queue.length}] ${job.model.label} · ${job.task.key}${record.error ? ` · error: ${record.error.slice(0, 120)}` : ''}`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, lane));
  console.log(`\n${done} answer(s) saved, ${failed} failed.`);

  const { ranked } = gradeAll(ROOT, { models }, tasks, { samples: SAMPLES });
  if (ranked.length) {
    console.log('\nUp-to-date rate (current ÷ graded answers):');
    for (const m of ranked) {
      console.log(`  ${m.label.padEnd(24)} ${(m.score * 100).toFixed(1).padStart(5)}%   outdated ${m.outdated}, current ${m.current}, unclear ${m.unclear}${m.errors ? `, errors ${m.errors}` : ''}`);
    }
    console.log('\nBuild the site with: npm run site');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
