#!/usr/bin/env node
// Print answers for a person to audit the grader: every "unclear" answer and every
// "outdated" verdict with the line that triggered it.
//
//   node scripts/review.mjs [--model id] [--verdict unclear|outdated|current] [--task library/id]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradeAll } from '../src/results.js';
import { loadTasks } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const modelList = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8'));
const only = arg('model');
const want = arg('verdict');
const taskKey = arg('task');
const { tasks } = loadTasks(ROOT);
const { all } = gradeAll(ROOT, { models: modelList.models.filter((m) => !only || m.id === only) }, tasks);

let shown = 0;
for (const m of all) {
  for (const pt of m.perTask) {
    if (taskKey && pt.key !== taskKey) continue;
    for (const a of pt.answers) {
      if (want ? a.verdict !== want : a.verdict === 'current') continue;
      shown++;
      console.log(`\n=== ${m.label} · ${pt.key} · ${a.verdict}${a.match ? ` · line ${a.match.line}: ${a.match.text}` : ''}`);
      if (a.verdict !== 'outdated') console.log((a.text || a.error || '').slice(0, 1500));
    }
  }
}
console.log(`\n${shown} answer(s) shown.`);
