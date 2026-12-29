#!/usr/bin/env node
// Render the social preview (site-assets/og.png, 1200×630) with headless Chrome.
// Shows the leaderboard's top models when results exist, the task counts otherwise.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gradeAll } from '../src/results.js';
import { loadTasks } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`, '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!CHROME) {
  console.log('Chrome not found: set CHROME to render the social preview.');
  process.exit(0);
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const { libraries, tasks } = loadTasks(ROOT);
const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const { ranked } = gradeAll(ROOT, models, tasks);
const body = ranked.length
  ? `<div class="rows">${ranked
      .slice(0, 5)
      .map((m) => `<div class="row"><span class="name">${esc(m.label)}</span><span class="bar"><i style="width:${(m.score * 100).toFixed(1)}%"></i></span><b>${Math.round(m.score * 100)}%</b></div>`)
      .join('')}</div>`
  : `<div class="stats"><div class="stat"><b>${tasks.length}</b><span>real breaking changes</span></div><div class="stat"><b>${libraries.length}</b><span>popular libraries</span></div><div class="stat"><b>0</b><span>models tested so far</span></div></div>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;width:1200px;height:630px;background:#1a1a19;color:#f0efec;font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;justify-content:space-between;padding:60px 72px;box-sizing:border-box}
.brand{display:flex;align-items:center;gap:14px;font-size:28px;font-weight:700;color:#c3c2b7}
h1{font-size:62px;line-height:1.06;margin:0;letter-spacing:-1.4px;max-width:1040px}
.stats{display:flex;gap:28px}.stat{flex:1;border:1px solid #34342f;border-radius:16px;padding:22px 26px}
.stat b{display:block;font-size:58px;line-height:1;color:#86b6ef;margin-bottom:8px}.stat span{font-size:24px;color:#c3c2b7}
.rows{display:grid;gap:12px}.row{display:grid;grid-template-columns:300px 1fr 90px;align-items:center;gap:18px;font-size:26px}
.bar{height:22px;background:#2a2a27;border-radius:0 6px 6px 0}.bar i{display:block;height:100%;background:#3987e5;border-radius:0 6px 6px 0}.row b{text-align:right}
.foot{font-size:22px;color:#9a998f}
</style></head><body>
<div class="brand"><svg width="34" height="34" viewBox="0 0 24 24"><path d="M4 6h10M4 12h7M4 18h12" stroke="#f0efec" stroke-width="2.4" stroke-linecap="round"/><path d="M17 4l4 4M21 4l-4 4" stroke="#e66767" stroke-width="2.4" stroke-linecap="round"/></svg>DeprecationBench</div>
<h1>Which AI coding model writes the most outdated code?</h1>
${body}
<div class="foot">Every change quoted from the library's own migration guide · open tasks, prompts and grader</div>
</body></html>`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-'));
const file = path.join(tmp, 'og.html');
fs.writeFileSync(file, html);
execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1200,630', `--screenshot=${path.join(ROOT, 'site-assets', 'og.png')}`, pathToFileURL(file).href], { stdio: 'ignore' });
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Wrote site-assets/og.png');
