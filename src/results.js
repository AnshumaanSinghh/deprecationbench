// Read raw answers from results/raw/ and grade them. Grading always runs from the
// raw answers, so a fixed pattern re-grades every model without new API calls.

import fs from 'node:fs';
import path from 'node:path';
import { gradeAnswer } from './grade.js';
import { promptHash } from './prompt.js';

/** "anthropic/claude-opus-5.5" -> "anthropic--claude-opus-5-5" */
export function modelSlug(id) {
  return String(id)
    .toLowerCase()
    .split('/')
    .map((part) => part.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
    .filter(Boolean)
    .join('--');
}

export function rawPath(root, modelId, task, sample) {
  return path.join(root, 'results', 'raw', modelSlug(modelId), task.lib.library, `${task.id}.${sample}.json`);
}

export function readRaw(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 95% Wilson score interval for k successes in n trials, as fractions. */
export function wilson(k, n, z = 1.96) {
  if (n === 0) return [0, 0];
  const p = k / n;
  const den = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

const yearsBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / (365.25 * 86400000);

/**
 * Grade every model on every task from the raw answers on disk.
 * @param {string} root
 * @param {{ models: object[] }} modelList models.json
 * @param {object[]} tasks from loadTasks
 * @param {{ samples?: number, asOf?: string }} [opts]
 */
export function gradeAll(root, modelList, tasks, { samples = 1, asOf } = {}) {
  const models = [];
  for (const m of modelList.models) {
    const perTask = [];
    let current = 0;
    let outdated = 0;
    let unclear = 0;
    let errors = 0;
    let missing = 0;
    let cost = 0;
    let lastRun = null;
    const byLibrary = new Map();
    const age = { old: { current: 0, outdated: 0 }, recent: { current: 0, outdated: 0 } };
    for (const t of tasks) {
      const answers = [];
      for (let s = 1; s <= samples; s++) {
        const raw = readRaw(rawPath(root, m.id, t, s));
        if (!raw || raw.promptHash !== promptHash(t.lib, t)) {
          missing++;
          continue;
        }
        if (raw.error) {
          errors++;
          answers.push({ sample: s, verdict: 'error', error: raw.error, match: null, text: '' });
          continue;
        }
        const g = gradeAnswer(t, raw.text);
        if (g.verdict === 'current') current++;
        else if (g.verdict === 'outdated') outdated++;
        else unclear++;
        if (typeof raw.cost === 'number') cost += raw.cost;
        if (!lastRun || raw.at > lastRun) lastRun = raw.at;
        answers.push({ sample: s, verdict: g.verdict, match: g.match, text: raw.text, finish: raw.finish ?? null });
        const lib = byLibrary.get(t.lib.library) ?? { library: t.lib.library, name: t.lib.name, current: 0, outdated: 0, unclear: 0 };
        lib[g.verdict]++;
        byLibrary.set(t.lib.library, lib);
        if (g.verdict !== 'unclear') {
          // Age of the change when the model answered (not when the site was built).
          const runDate = (raw.at ?? asOf ?? new Date().toISOString()).slice(0, 10);
          const bucket = yearsBetween(t.released, runDate) >= 2 ? 'old' : 'recent';
          age[bucket][g.verdict]++;
        }
      }
      perTask.push({ key: t.key, answers });
    }
    const graded = current + outdated;
    models.push({
      ...m,
      slug: modelSlug(m.id),
      current,
      outdated,
      unclear,
      errors,
      missing,
      answered: current + outdated + unclear,
      score: graded ? current / graded : null,
      interval: wilson(current, graded),
      outdatedRate: current + outdated + unclear ? outdated / (current + outdated + unclear) : null,
      age,
      cost: cost || null,
      lastRun,
      byLibrary: [...byLibrary.values()],
      perTask,
    });
  }
  // Only a model that answered (almost) every task is ranked; a partial run could
  // otherwise top the table on a handful of answers.
  for (const m of models) m.coverage = tasks.length ? m.answered / (tasks.length * samples) : 0;
  const ranked = models
    .filter((m) => m.score != null && m.coverage >= MIN_COVERAGE)
    .sort((a, b) => b.score - a.score || a.outdated - b.outdated || a.label.localeCompare(b.label));
  const partial = models.filter((m) => m.answered > 0 && !ranked.includes(m));
  const pending = models.filter((m) => m.answered === 0);
  return { ranked, partial, pending, all: models };
}

/** Share of tasks a model must have answered (current, outdated or unclear) to be ranked. */
export const MIN_COVERAGE = 0.9;
