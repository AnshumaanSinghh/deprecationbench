#!/usr/bin/env node
// Build the static site into dist/ from the tasks and the raw answers.
//
//   node scripts/build-site.mjs [--out dist] [--samples 1]
//
// Answers are graded here, from results/raw/, so the site always reflects the current
// patterns. Before the first run the site still builds: it says that no model results
// have been published and shows the task catalog instead of a leaderboard.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, inline, page, pct } from '../src/html.js';
import { buildMessages } from '../src/prompt.js';
import { gradeAll, MIN_COVERAGE } from '../src/results.js';
import { loadTasks } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const OUT = path.resolve(ROOT, arg('out', 'dist'));
const SAMPLES = Number(arg('samples', 1));
const SITE = 'https://anshumaansinghh.github.io/deprecationbench/';

const modelList = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const { libraries, tasks } = loadTasks(ROOT);
const results = gradeAll(ROOT, modelList, tasks, { samples: SAMPLES });
const ranked = results.ranked;
const hasResults = ranked.length > 0;
const lastRun = ranked.map((m) => m.lastRun).filter(Boolean).sort().at(-1)?.slice(0, 10) ?? null;

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'site-assets'))) fs.copyFileSync(path.join(ROOT, 'site-assets', f), path.join(OUT, 'assets', f));

function write(rel, html) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

const taskHref = (t, up = '') => `${up}tasks/${t.lib.library}/${t.id}.html`;
const modelHref = (m, up = '') => `${up}models/${m.slug}.html`;
const verdictLabel = { current: '✓ current', outdated: '✗ outdated', unclear: '? unclear', error: '! error', missing: '· not run' };
const verdict = (v) => `<span class="verdict v-${v}">${verdictLabel[v] ?? v}</span>`;
const ecoCount = (e) => libraries.filter((l) => l.ecosystem === e).length;
const year = (d) => d.slice(0, 4);
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// How many models wrote outdated code for each task.
const taskStats = new Map(tasks.map((t) => [t.key, { outdated: 0, current: 0, unclear: 0 }]));
for (const m of ranked) for (const pt of m.perTask) for (const a of pt.answers) if (taskStats.get(pt.key)[a.verdict] != null) taskStats.get(pt.key)[a.verdict]++;

// ------------------------------------------------------------------ leaderboard chart
function leaderboardChart() {
  const rows = ranked
    .map((m) => {
      const w = Math.max(0.5, m.score * 100);
      const [lo, hi] = m.interval;
      const tipText = `${m.label}: ${pct(m.score, 1)} up to date (95% interval ${pct(lo)} to ${pct(hi)}). ${m.current} current, ${m.outdated} outdated, ${m.unclear} unclear.`;
      return `<div class="bar-row"><div class="label"><a href="${modelHref(m)}">${esc(m.label)}</a> <small>${esc(m.vendor)}</small></div><div class="track"><div class="fill" style="width:${w.toFixed(2)}%" tabindex="0" data-tip="${esc(tipText)}"></div><span class="value">${pct(m.score, 1)}</span></div></div>`;
    })
    .join('\n');
  return `<figure class="chart" aria-label="Up-to-date rate by model"><div class="bars">${rows}</div><div class="axis" aria-hidden="true"><span></span><div><span>0%</span><span>50%</span><span>100%</span></div></div></figure>`;
}

function leaderboardTable() {
  const rows = ranked
    .map((m, i) => {
      const oldTotal = m.age.old.current + m.age.old.outdated;
      return `<tr><td class="num">${i + 1}</td><td><a href="${modelHref(m)}">${esc(m.label)}</a></td><td>${esc(m.vendor)}</td><td class="num"><b>${pct(m.score, 1)}</b></td><td class="num">${pct(m.interval[0])}–${pct(m.interval[1])}</td><td class="num">${m.outdated}</td><td class="num">${m.current}</td><td class="num">${m.unclear}</td><td class="num">${m.answered}/${tasks.length}</td><td class="num">${oldTotal ? pct(m.age.old.outdated / oldTotal) : '–'}</td></tr>`;
    })
    .join('\n');
  return `<div class="table-wrap"><table><thead><tr><th class="num">#</th><th>Model</th><th>Vendor</th><th class="num">Up to date</th><th class="num">95% interval</th><th class="num">Outdated</th><th class="num">Current</th><th class="num">Unclear</th><th class="num">Answered</th><th class="num">Outdated on changes 2+ years old</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function heatmap() {
  const head = ranked.map((m) => `<th scope="col" title="${esc(m.label)}">${esc(m.label.replace(/^(Claude|Gemini|GPT-)\s?/, ''))}</th>`).join('');
  const rows = libraries
    .map((l) => {
      const cells = ranked
        .map((m) => {
          const s = m.byLibrary.find((b) => b.library === l.library);
          const graded = s ? s.current + s.outdated : 0;
          if (!graded) return '<td class="na" title="No graded answers">–</td>';
          const share = s.current / graded;
          const step = Math.min(6, Math.round(share * 6));
          return `<td class="s${step}" tabindex="0" data-tip="${esc(`${m.label} on ${l.name}: ${s.current} of ${graded} current`)}">${Math.round(share * 100)}</td>`;
        })
        .join('');
      return `<tr><th class="lib" scope="row"><a href="tasks/index.html#${esc(l.library)}">${esc(l.name)}</a></th>${cells}</tr>`;
    })
    .join('\n');
  const legend = [0, 1, 2, 3, 4, 5, 6].map((s) => `<span><span class="swatch" style="background:var(--seq-${s})"></span>${Math.round((s / 6) * 100)}%</span>`).join('');
  return `<div class="legend">Share of a model's answers for a library that were current:${legend}</div><div class="table-wrap"><table class="heat"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function trapsTable() {
  const top = tasks
    .map((t) => ({ t, s: taskStats.get(t.key) }))
    .filter((x) => x.s.outdated > 0)
    .sort((a, b) => b.s.outdated - a.s.outdated || a.t.released.localeCompare(b.t.released))
    .slice(0, 12);
  if (!top.length) return '<p class="muted">No model wrote outdated code on any task.</p>';
  const rows = top
    .map(({ t, s }) => `<tr><td><a href="${taskHref(t)}">${inline(t.title)}</a></td><td>${esc(t.lib.name)}</td><td class="num">${esc(t.since)}</td><td class="num">${year(t.released)}</td><td class="num"><b>${s.outdated}</b> of ${s.outdated + s.current + s.unclear}</td></tr>`)
    .join('\n');
  return `<div class="table-wrap"><table><thead><tr><th>Change</th><th>Library</th><th class="num">Since</th><th class="num">Year</th><th class="num">Models that wrote the old API</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const oldest = tasks.reduce((a, t) => (t.released < a ? t.released : a), '9999');
const intro = `<p class="lede">${tasks.length} real breaking changes in ${libraries.length} popular libraries (${ecoCount('npm')} npm, ${ecoCount('pypi')} PyPI). Each model is asked to write ordinary code in a project whose manifest shows the current version. If it reaches for the API the library removed or replaced, the answer is outdated. Every change is quoted from the library's own migration guide or changelog.</p>`;

function indexPage() {
  let body = `<h1>Which AI coding model writes the most outdated code?</h1>`;
  if (!hasResults) body += `<div class="callout"><b>No model results have been published yet.</b> No model has been scored, so there is no ranking here. What you can use today: ${tasks.length} sourced tasks, the grader and the test harness. To run it yourself you need an OpenRouter key, and model calls cost money: <code>npm run estimate</code> prints the expected cost first. <a href="methodology.html">How it works</a>.</div>`;
  body += intro;
  if (hasResults) {
    const best = ranked[0];
    const worst = ranked.at(-1);
    const totalOutdated = ranked.reduce((a, m) => a + m.outdated, 0);
    const totalGraded = ranked.reduce((a, m) => a + m.outdated + m.current, 0);
    body += `<div class="kpis"><div class="kpi"><b>${ranked.length}</b><span>models tested${lastRun ? ` · ${fmtDate(lastRun)}` : ''}</span></div><div class="kpi"><b>${pct(totalOutdated / totalGraded)}</b><span>of all graded answers used a removed or replaced API</span></div><div class="kpi"><b>${pct(best.score)}</b><span>best: ${esc(best.label)}</span></div><div class="kpi"><b>${pct(worst.score)}</b><span>lowest: ${esc(worst.label)}</span></div></div>`;
    body += `<h2>Up-to-date rate</h2><p class="muted small">Share of graded answers (current + outdated) that used the current API. Hover a bar for counts. The table below has the same numbers.</p>${leaderboardChart()}${leaderboardTable()}`;
    body += `<h2>The traps most models fall into</h2>${trapsTable()}`;
    body += `<h2>By library</h2>${heatmap()}`;
    const why = (m) => (m.coverage < MIN_COVERAGE ? `${m.answered} of ${tasks.length} tasks answered; ${pct(MIN_COVERAGE)} needed` : 'no answer could be graded');
    if (results.partial.length) body += `<p class="muted small">Not ranked: ${results.partial.map((m) => `${esc(m.label)} (${why(m)})`).join(', ')}.</p>`;
    if (results.pending.length) body += `<p class="muted small">Not run yet: ${results.pending.map((m) => esc(m.label)).join(', ')}.</p>`;
  } else {
    body += `<div class="kpis"><div class="kpi"><b>${tasks.length}</b><span>tasks</span></div><div class="kpi"><b>${libraries.length}</b><span>libraries</span></div><div class="kpi"><b>${modelList.models.length}</b><span>models planned for the first run, 0 tested so far</span></div><div class="kpi"><b>${year(oldest)}–${year(tasks.reduce((a, t) => (t.released > a ? t.released : a), '0000'))}</b><span>when the changes shipped</span></div></div>`;
    body += `<h2>Models planned for the first run (not tested yet)</h2><ul>${modelList.models.map((m) => `<li>${esc(m.label)} <span class="muted">(${esc(m.vendor)})</span></li>`).join('')}</ul>`;
    body += `<h2>A few of the tasks</h2><ul class="task-list">${tasks
      .filter((_, i) => i % Math.max(1, Math.floor(tasks.length / 8)) === 0)
      .slice(0, 8)
      .map((t) => `<li><a href="${taskHref(t)}">${inline(t.title)}</a> <span class="muted">· ${esc(t.lib.name)} ${esc(t.since)} (${year(t.released)})</span></li>`)
      .join('')}</ul><p><a href="tasks/index.html">All ${tasks.length} tasks →</a></p>`;
  }
  body += `<h2>How it works</h2><ol><li>Each task is a change from the library's official migration guide or changelog, quoted on the task page.</li><li>The model sees the project's <code>package.json</code> or <code>requirements.txt</code> with the current version, and a plain request that never names the old or new API.</li><li>Code blocks are graded with patterns for the old and the new API, after comments are removed. <a href="methodology.html">Details and limits</a>.</li></ol>`;
  return page({ title: 'DeprecationBench: which AI coding model writes the most outdated code?', description: `${tasks.length} real breaking changes in ${libraries.length} popular libraries. ${hasResults ? 'How often each AI coding model still writes the removed API.' : 'An open benchmark for AI coding models. No model results published yet.'}`, body, canonical: SITE, active: 'home' });
}

function tasksIndex() {
  const groups = libraries
    .map((l) => {
      const items = l.tasks
        .map((t0) => {
          const t = tasks.find((x) => x.key === `${l.library}/${t0.id}`);
          const dots = hasResults
            ? `<span class="dots" aria-hidden="true">${ranked.map((m) => `<span class="dot ${m.perTask.find((p) => p.key === t.key)?.answers[0]?.verdict ?? ''}"></span>`).join('')}</span>`
            : '';
          const s = taskStats.get(t.key);
          return `<li><a href="${t.lib.library}/${t.id}.html">${inline(t.title)}</a> <span class="muted small">· since ${esc(t.since)} (${fmtDate(t.released)})</span>${hasResults ? ` <span class="small muted">· ${s.outdated} outdated</span> ${dots}` : ''}</li>`;
        })
        .join('');
      return `<section id="${esc(l.library)}"><h2>${esc(l.name)} <span class="tag">${esc(l.ecosystem)}</span> <span class="muted small">${esc(l.package)} ${esc(l.version)}</span></h2><ul class="task-list">${items}</ul></section>`;
    })
    .join('\n');
  const legend = hasResults ? `<div class="legend"><span><span class="dot current"></span> current</span><span><span class="dot outdated"></span> outdated</span><span><span class="dot"></span> unclear or not run</span><span>One dot per model, in leaderboard order.</span></div>` : '';
  const body = `<h1>All ${tasks.length} tasks</h1><p class="lede">Every task is a breaking change quoted from the library's own documentation. Open one to see the exact prompt and the patterns${hasResults ? ", and every model's answer" : ''}.</p>${legend}${groups}`;
  return page({ title: `All ${tasks.length} tasks · DeprecationBench`, description: `The ${tasks.length} breaking changes DeprecationBench tests, across ${libraries.length} libraries.`, depth: 1, body, canonical: `${SITE}tasks/`, active: 'tasks' });
}

function taskPage(t) {
  const { user } = buildMessages(t.lib, t);
  const pats = (list) => list.map((p) => `<li><code>${esc(p.regex)}</code>${p.flags ? ` <span class="muted small">flags ${esc(p.flags)}</span>` : ''}</li>`).join('');
  let answers = '';
  if (hasResults) {
    answers = `<h2>Answers</h2>${ranked
      .map((mod) => {
        const pt = mod.perTask.find((p) => p.key === t.key);
        const a = pt?.answers[0];
        if (!a) return `<details><summary class="answer-head"><b>${esc(mod.label)}</b> ${verdict('missing')}</summary></details>`;
        const hit = a.match ? `<span class="hit">line ${a.match.line}: ${esc(a.match.text)}</span>` : '';
        const body = a.verdict === 'error' ? `<p class="muted">${esc(a.error)}</p>` : `<pre><code>${esc(a.text)}</code></pre>${a.finish && !/^(stop|end_turn|STOP|completed)$/i.test(a.finish) ? `<p class="muted small">Finish reason: ${esc(a.finish)}</p>` : ''}`;
        return `<details><summary class="answer-head"><b>${esc(mod.label)}</b> ${verdict(a.verdict)} ${hit}</summary>${body}</details>`;
      })
      .join('\n')}`;
  }
  const body = `<p class="muted small"><a href="../index.html#${esc(t.lib.library)}">${esc(t.lib.name)}</a> · ${esc(t.lib.ecosystem)} · since ${esc(t.since)}, released ${fmtDate(t.released)} · ${esc(t.kind)}</p>
<h1>${inline(t.title)}</h1>
<blockquote>${esc(t.source.quote)}<br><a href="${esc(t.source.url)}" rel="nofollow">${esc(t.source.url)}</a></blockquote>
<h2>What every model was asked</h2>
<pre class="prompt"><code>${esc(user)}</code></pre>
<p class="muted small">System prompt (same for every task): see <a href="../../methodology.html#prompt">Methodology</a>.</p>
<h2>How it is graded</h2>
<p>Outdated if the code matches any of:</p><ul>${pats(t.outdated)}</ul>
<p>Otherwise current if it matches any of:</p><ul>${pats(t.current)}</ul>
<p class="muted small">Comments are removed before matching. Neither matches: unclear.</p>
${answers}`;
  return page({ title: `${t.title.replace(/`/g, '')} · ${t.lib.name} · DeprecationBench`, description: `${t.lib.name} ${t.since}: ${t.title.replace(/`/g, '')}. Which AI models still write the old API?`, depth: 2, body, canonical: `${SITE}tasks/${t.lib.library}/${t.id}.html` });
}

function modelPage(m) {
  const outdated = [];
  for (const pt of m.perTask) for (const a of pt.answers) if (a.verdict === 'outdated') outdated.push({ t: tasks.find((x) => x.key === pt.key), a });
  const libRows = m.byLibrary
    .slice()
    .sort((a, b) => b.outdated - a.outdated || a.name.localeCompare(b.name))
    .map((b) => `<tr><td>${esc(b.name)}</td><td class="num">${b.current}</td><td class="num">${b.outdated}</td><td class="num">${b.unclear}</td></tr>`)
    .join('');
  const list = outdated.length
    ? `<ul class="task-list">${outdated.map(({ t, a }) => `<li><a href="../${taskHref(t)}">${inline(t.title)}</a> <span class="muted small">· ${esc(t.lib.name)} ${esc(t.since)} (${year(t.released)})</span><br><span class="hit">${esc(a.match?.text ?? '')}</span></li>`).join('')}</ul>`
    : '<p>None.</p>';
  const rank = ranked.indexOf(m) + 1;
  const body = `<p class="muted small"><a href="../index.html">Leaderboard</a> · ${esc(m.vendor)} · <code>${esc(m.id)}</code> via ${esc(m.provider)}</p>
<h1>${esc(m.label)}</h1>
<div class="kpis"><div class="kpi"><b>${pct(m.score, 1)}</b><span>up to date (rank ${rank} of ${ranked.length})</span></div><div class="kpi"><b>${m.outdated}</b><span>outdated answers</span></div><div class="kpi"><b>${m.current}</b><span>current answers</span></div><div class="kpi"><b>${m.unclear}</b><span>unclear${m.errors ? ` · ${m.errors} errors` : ''}</span></div></div>
<h2>Where it wrote the old API (${outdated.length})</h2>${list}
<h2>By library</h2><div class="table-wrap"><table><thead><tr><th>Library</th><th class="num">Current</th><th class="num">Outdated</th><th class="num">Unclear</th></tr></thead><tbody>${libRows}</tbody></table></div>
${m.lastRun ? `<p class="muted small">Run on ${fmtDate(m.lastRun.slice(0, 10))}${m.cost ? ` · cost reported by the provider: $${m.cost.toFixed(2)}` : ''}.</p>` : ''}`;
  return page({ title: `${m.label} · DeprecationBench`, description: `${m.label} wrote current code in ${pct(m.score, 1)} of graded answers on ${tasks.length} real breaking changes.`, depth: 1, body, canonical: `${SITE}models/${m.slug}.html` });
}

function methodologyPage() {
  const body = `<h1>Methodology</h1>
<p class="lede">What is tested, how answers are graded, and what the numbers do not say.</p>
<h2>The tasks</h2>
<p>Each task is one breaking change in a popular npm or PyPI library: an API that was removed, renamed, changed or formally deprecated. Every change cites the library's own migration guide, upgrade guide, changelog or release notes, with a sentence copied from it. The changes come from a research database where each quote was re-fetched from the source and checked word for word. Tasks were chosen where the old API was common in tutorials and answers before the change, so a model that learned from them is tempted, and where the old code is visible in the code itself (behaviour-only changes are left out).</p>
<p>The library versions are the latest stable releases on the registry on each library's <code>checked</code> date. The model always sees that version.</p>
<p>A few tasks cover APIs that are <b>deprecated</b> rather than removed: they still run in the pinned version, but the library has announced their removal and tells users to change their code now. Writing them in new code counts as outdated. Each task page shows its kind.</p>
<h2 id="prompt">The prompt</h2>
<p>Every model gets the same system prompt:</p><pre><code>${esc(buildMessages(tasks[0].lib, tasks[0]).system)}</code></pre>
<p>The user message is the project's <code>package.json</code> (npm) or <code>requirements.txt</code> (PyPI), optional starter code, and a plain request that never names the old or the new API. No temperature or other sampling setting is sent; each model runs with its provider's defaults, including its default reasoning behaviour.</p>
<h2>Grading</h2>
<ol><li>Code is taken from the fenced code blocks in the answer, or the whole answer if it has none.</li><li>Comments are removed (and Python docstrings), so explaining the old API in a comment is not penalised.</li><li>If a pattern for the old API matches, the answer is <b>outdated</b>. Otherwise, if a pattern for the current API matches, it is <b>current</b>. Otherwise it is <b>unclear</b>: no code, a refusal, or code that solves the task another way.</li></ol>
<p>Each task's patterns are tested against at least two old-style and two current-style example answers; the checker fails if any example lands in the wrong bucket. The patterns for every task are on its page.</p>
<h2>The score</h2>
<p><b>Up to date</b> = current ÷ (current + outdated). Unclear answers are left out of the score and shown separately. The 95% interval is a Wilson score interval on that share. With one answer per task, a difference of a few points between two models is within noise: compare the intervals.</p>
<p>"Changes 2+ years old" splits out changes released at least two years before the model answered, which every current model had time to learn.</p>
<p>A model is ranked only when it answered at least ${pct(MIN_COVERAGE)} of the tasks (errors and missing answers count against this); a partial run is listed separately. The leaderboard uses the first answer to each task.</p>
<h2>Limits</h2>
<ul><li>Patterns are not a compiler. An answer can avoid the old API and still be wrong; the benchmark only measures whether the removed API was used.</li><li>A model that mentions both the old and the new way in code (for example "for v5 use…, for v6 use…") is marked outdated, because it offered code that no longer works.</li><li>Recent changes test knowledge cutoffs as much as reasoning. The manifest states the version, so a careful model can still notice it.</li><li>Answers are single samples at provider defaults. Run <code>npm run bench -- --samples 3</code> to measure variance.</li></ul>
<h2>Reproduce it</h2>
<pre><code>git clone https://github.com/AnshumaanSinghh/deprecationbench
cd deprecationbench
npm run estimate                      # cost estimate, no model calls
OPENROUTER_API_KEY=… npm run bench    # every model in models.json
npm run site                          # build this site into dist/</code></pre>
<p>${hasResults ? 'Every raw answer is committed in <code>results/raw/</code>, so anyone can re-grade without spending anything.' : 'No model results have been published yet. When a run is published, every raw answer will be committed in <code>results/raw/</code>, so anyone can re-grade without spending anything.'}</p>`;
  return page({ title: 'Methodology · DeprecationBench', description: 'How DeprecationBench picks breaking changes, prompts models and grades their code.', body, canonical: `${SITE}methodology.html`, active: 'method' });
}

write('index.html', indexPage());
write('tasks/index.html', tasksIndex());
for (const t of tasks) write(taskHref(t), taskPage(t));
for (const m of ranked) write(modelHref(m), modelPage(m));
write('methodology.html', methodologyPage());
write('404.html', page({ title: 'Not found · DeprecationBench', description: 'Page not found.', baseHref: '/deprecationbench/', body: '<h1>Not found</h1><p><a href="index.html">Go to the home page</a>.</p>' }));

const summary = {
  generated: new Date().toISOString(),
  tasks: tasks.length,
  libraries: libraries.length,
  lastRun,
  models: ranked.map((m) => ({ id: m.id, label: m.label, vendor: m.vendor, score: m.score, interval: m.interval, current: m.current, outdated: m.outdated, unclear: m.unclear, errors: m.errors })),
  pending: results.pending.map((m) => m.id),
};
write('data/results.json', `${JSON.stringify(summary, null, 1)}\n`);
write(
  'data/tasks.json',
  `${JSON.stringify(
    tasks.map((t) => ({ key: t.key, library: t.lib.library, ecosystem: t.lib.ecosystem, version: t.lib.version, since: t.since, released: t.released, kind: t.kind, title: t.title, source: t.source })),
    null,
    1,
  )}\n`,
);
const urls = ['', 'tasks/', 'methodology.html', ...tasks.map((t) => taskHref(t)), ...ranked.map((m) => modelHref(m))];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${SITE}${u}</loc></url>`).join('\n')}\n</urlset>\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${SITE}sitemap.xml\n`);
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
console.log(`Built ${OUT}: ${tasks.length} task pages, ${ranked.length} model pages${hasResults ? '' : ' (no results yet)'}.`);
