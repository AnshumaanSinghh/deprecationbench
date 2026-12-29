// End to end: run the harness against a mock provider, resume, grade and build the site.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chatCompletion, startMock } from './mock-server.js';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbench-'));
  for (const d of ['src', 'scripts', 'site-assets']) fs.cpSync(path.join(REPO, d), path.join(dir, d), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tasks', 'npm'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'tasks', 'npm', 'react-router.json'), path.join(dir, 'tasks', 'npm', 'react-router.json'));
  fs.copyFileSync(path.join(REPO, 'package.json'), path.join(dir, 'package.json'));
  fs.writeFileSync(
    path.join(dir, 'models.json'),
    JSON.stringify({
      models: [
        { id: 'test/good', label: 'Good Model', vendor: 'Test', provider: 'openrouter' },
        { id: 'test/bad', label: 'Bad Model', vendor: 'Test', provider: 'openrouter' },
        { id: 'test/xss', label: 'Sneaky <b>Model</b>', vendor: 'Test', provider: 'openrouter' },
      ],
    }),
  );
  return dir;
}

test('run, resume, grade and build the site', async () => {
  const dir = sandbox();
  const lib = JSON.parse(fs.readFileSync(path.join(dir, 'tasks', 'npm', 'react-router.json'), 'utf8'));
  const mock = await startMock(({ url, body }) => {
    if (url.endsWith('/models')) return { body: { data: [{ id: 'test/good', pricing: { prompt: '0.000001', completion: '0.000002' } }] } };
    const user = body.messages.at(-1).content;
    const task = lib.tasks.find((t) => user.endsWith(t.prompt));
    if (!task) return { status: 400, body: { error: 'unknown task' } };
    if (body.model === 'test/good') return { body: chatCompletion(task.examples.current[1], { cost: 0.001 }) };
    if (body.model === 'test/bad') return { body: chatCompletion(task.examples.outdated[1]) };
    return { body: chatCompletion('Here you go: <script>alert(1)</script>\n```jsx\n<img src=x onerror=alert(1)>\n```') };
  });
  const env = { ...process.env, OPENROUTER_API_KEY: 'test', OPENROUTER_BASE_URL: mock.base };
  try {
    const est = await run(process.execPath, ['scripts/run.mjs', '--dry-run'], { cwd: dir, env });
    assert.match(est.stdout, /Good Model\s+3 requests\s+~\$0\.01/);
    assert.match(est.stdout, /price unknown/);
    assert.equal(mock.requests.filter((r) => !r.url.endsWith('/models')).length, 0, 'a dry run makes no model calls');

    const first = await run(process.execPath, ['scripts/run.mjs', '--concurrency', '3'], { cwd: dir, env });
    assert.match(first.stdout, /9 request\(s\) to make/);
    assert.match(first.stdout, /9 answer\(s\) saved, 0 failed/);
    assert.match(first.stdout, /Good Model\s+100\.0%/);
    assert.match(first.stdout, /Bad Model\s+0\.0%/);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'results', 'raw', 'test--good', 'react-router', 'switch-to-routes.1.json'), 'utf8'));
    assert.equal(raw.model, 'test/good');
    assert.equal(raw.cost, 0.001);
    assert.match(raw.promptHash, /^[0-9a-f]{16}$/);

    const again = await run(process.execPath, ['scripts/run.mjs'], { cwd: dir, env });
    assert.match(again.stdout, /0 request\(s\) to make/, 'answers on disk are reused');

    // A changed prompt invalidates only that task's cached answers.
    lib.tasks[0].prompt += ' Use function components.';
    fs.writeFileSync(path.join(dir, 'tasks', 'npm', 'react-router.json'), JSON.stringify(lib));
    const changed = await run(process.execPath, ['scripts/run.mjs', '--models', 'test/good'], { cwd: dir, env });
    assert.match(changed.stdout, /1 request\(s\) to make/);

    // The bad model now has 2 of 3 answers for the current prompts: below the coverage bar.
    const partial = await run(process.execPath, ['scripts/build-site.mjs', '--out', 'site-out'], { cwd: dir, env });
    assert.match(partial.stdout, /3 task pages, 1 model pages/);
    const partialIndex = fs.readFileSync(path.join(dir, 'site-out', 'index.html'), 'utf8');
    assert.match(partialIndex, /Not ranked: Bad Model \(2 of 3 tasks answered; 90% needed\)/);
    assert.match(partialIndex, /Sneaky &lt;b&gt;Model&lt;\/b&gt; \(2 of 3 tasks answered/);
    const changedPage = fs.readFileSync(path.join(dir, 'site-out', 'tasks', 'react-router', 'switch-to-routes.html'), 'utf8');
    assert.doesNotMatch(changedPage, /<b>Bad Model<\/b>/, 'only ranked models are listed on task pages');
    await run(process.execPath, ['scripts/run.mjs', '--models', 'test/bad,test/xss'], { cwd: dir, env });

    const built = await run(process.execPath, ['scripts/build-site.mjs', '--out', 'site-out'], { cwd: dir, env });
    assert.match(built.stdout, /3 task pages, 2 model pages/);
    const out = path.join(dir, 'site-out');
    const index = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    assert.ok(index.indexOf('Good Model') < index.indexOf('Bad Model'), 'ranked best first');
    assert.match(index, /100\.0%/);
    assert.match(index, /Answered/);
    assert.match(index, /Not ranked: Sneaky &lt;b&gt;Model&lt;\/b&gt; \(no answer could be graded\)/, 'all-unclear answers are not ranked');
    assert.match(index, />3\/3</, 'coverage column');
    assert.ok(!index.includes('<b>Model</b>'), 'model labels are escaped');
    const taskPage = fs.readFileSync(path.join(out, 'tasks', 'react-router', 'use-history-to-use-navigate.html'), 'utf8');
    assert.match(taskPage, /✗ outdated/);
    assert.match(taskPage, /✓ current/);
    assert.match(taskPage, /line \d+: import \{ useHistory \}/);
    assert.match(taskPage, /Most of the time this means changing useHistory/);
    assert.match(fs.readFileSync(path.join(out, 'tasks', 'react-router', 'switch-to-routes.html'), 'utf8'), /In order to use v6/);
    assert.match(fs.readFileSync(path.join(out, '404.html'), 'utf8'), /<base href="\/deprecationbench\/">/);
    const results = JSON.parse(fs.readFileSync(path.join(out, 'data', 'results.json'), 'utf8'));
    assert.deepEqual(results.models.map((m) => m.id), ['test/good', 'test/bad']);
    assert.ok(fs.existsSync(path.join(out, 'models', 'test--good.html')));
    assert.ok(fs.existsSync(path.join(out, 'assets', 'site.css')));
    assert.ok(fs.existsSync(path.join(out, '.nojekyll')));
    for (const f of walk(out).filter((f) => f.endsWith('.html'))) {
      const html = fs.readFileSync(f, 'utf8');
      assert.ok(!/<script>alert|<img src=x/.test(html), `unescaped model output in ${path.relative(out, f)}`);
      for (const href of [...html.matchAll(/href="([^"#:]+\.html)(#[^"]*)?"/g)].map((m) => m[1])) {
        assert.ok(fs.existsSync(path.resolve(path.dirname(f), href)), `broken link ${href} in ${path.relative(out, f)}`);
      }
    }
  } finally {
    await mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing key stops the run without caching errors', async () => {
  const dir = sandbox();
  try {
    const env = { ...process.env, OPENROUTER_API_KEY: '' };
    const r = await run(process.execPath, ['scripts/run.mjs', '--models', 'test/good'], { cwd: dir, env });
    assert.match(r.stderr, /Set OPENROUTER_API_KEY/);
    assert.ok(!fs.existsSync(path.join(dir, 'results', 'raw', 'test--good', 'react-router', 'switch-to-routes.1.json')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the site builds before any results exist', async () => {
  const dir = sandbox();
  try {
    const r = await run(process.execPath, ['scripts/build-site.mjs', '--out', 'site-out'], { cwd: dir });
    assert.match(r.stdout, /no results yet/);
    const index = fs.readFileSync(path.join(dir, 'site-out', 'index.html'), 'utf8');
    assert.match(index, /No model results have been published yet/);
    assert.match(index, /0 tested so far/);
    assert.doesNotMatch(index, /<th[^>]*>Up to date<|class="chart"/, 'no empty leaderboard');
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'site-out', 'methodology.html'), 'utf8'), /Every raw answer is committed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
}
