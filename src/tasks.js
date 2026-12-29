// Load and validate the task files: tasks/<ecosystem>/<library>.json.

import fs from 'node:fs';
import path from 'node:path';
import { compile, gradeAnswer, gradableCode } from './grade.js';

export const LANGUAGES = ['js', 'jsx', 'ts', 'tsx', 'vue', 'svelte', 'python', 'json', 'css', 'html', 'yaml', 'toml', 'sh'];
export const KINDS = ['removed', 'renamed', 'changed', 'deprecated'];
// Words that would tell the model what the task is testing.
const GIVEAWAY = /\b(deprecat\w*|migrat\w*|upgrad\w*|legacy|removed|breaking|outdated|old api|new api|latest api|modern api|v\d+\s+(api|syntax|style))\b/i;

/** Compare two versions like "6.0.0" or "2.0.0rc1" by their numeric parts. */
export function compareVersions(a, b) {
  const pa = String(a).split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** Every task, flattened with its library. Sorted by library, then file order. */
export function loadTasks(root) {
  const libraries = loadLibraries(root);
  const tasks = [];
  for (const lib of libraries) {
    for (const t of lib.tasks) tasks.push({ ...t, key: `${lib.library}/${t.id}`, lib });
  }
  return { libraries, tasks };
}

export function loadLibraries(root) {
  const dir = path.join(root, 'tasks');
  const out = [];
  for (const eco of fs.readdirSync(dir).sort()) {
    const ecoDir = path.join(dir, eco);
    if (!fs.statSync(ecoDir).isDirectory()) continue;
    for (const f of fs.readdirSync(ecoDir).filter((x) => x.endsWith('.json')).sort()) {
      const lib = JSON.parse(fs.readFileSync(path.join(ecoDir, f), 'utf8'));
      lib.file = `tasks/${eco}/${f}`;
      out.push(lib);
    }
  }
  return out;
}

const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const isVersion = (v) => typeof v === 'string' && /^\d+(\.\d+){0,2}([a-z0-9.+-]*)$/i.test(v);

/** Patterns that could backtrack badly: a quantified group that itself contains a quantifier. */
export function riskyRegex(src) {
  return /\((?:[^()\\]|\\.)*[*+](?:[^()\\]|\\.)*\)\s*[*+{]/.test(src) || /(\.\*|\.\+)\s*(\.\*|\.\+)/.test(src) || src.length > 300;
}

function timeMs(re, s) {
  const t0 = performance.now();
  re.exec(s);
  return performance.now() - t0;
}

/**
 * Time a pattern against inputs that make backtracking regexes blow up: runs of one
 * character (spaces, letters, newlines...) that end without a match. Exponential patterns
 * like (.|\s)*X slow down sharply on short runs; polynomial ones on long runs.
 */
export function slowRegex(pattern) {
  let re;
  try {
    re = compile(pattern);
  } catch {
    return false;
  }
  const units = [' ', 'a', '\n', '\t', '_', '<', '.', 'a ', ' \n', 'ab', '0', 'aa'];
  // Lengths grow slowly, so an exponential pattern crosses the time limit while each
  // step is still cheap, instead of hanging on one huge input.
  const lengths = [];
  for (let n = 4; n <= 64; n += 4) lengths.push(n);
  for (let n = 80; n <= 6000; n = Math.ceil(n * 1.25)) lengths.push(n);
  for (const u of units) {
    for (const n of lengths) {
      const s = u.repeat(Math.max(1, Math.round(n / u.length))) + '!\u0000';
      // A busy machine can stall any single run, so a pattern is slow only if every try is slow.
      let tries = 0;
      while (tries < 3 && timeMs(re, s) > 50) tries++;
      if (tries === 3) return true;
    }
  }
  return false;
}

function checkPatterns(list, label, errors) {
  if (!Array.isArray(list) || list.length === 0) {
    errors.push(`${label}: needs at least one pattern`);
    return false;
  }
  let ok = true;
  for (const p of list) {
    if (!p || !isStr(p.regex)) {
      errors.push(`${label}: every pattern needs a "regex"`);
      ok = false;
      continue;
    }
    if (p.flags != null && !/^[isu]*$/.test(p.flags)) errors.push(`${label}: flags may only use i, s and u ("${p.flags}")`);
    try {
      compile(p);
    } catch (e) {
      errors.push(`${label}: regex does not compile: ${p.regex} (${e.message})`);
      ok = false;
    }
    if (riskyRegex(p.regex)) errors.push(`${label}: regex may backtrack badly or is too long: ${p.regex}`);
    else if (slowRegex(p)) errors.push(`${label}: regex is slow on long or repetitive input (catastrophic backtracking): ${p.regex}`);
  }
  return ok;
}

/**
 * Validate one library file. Returns a list of error strings (empty when valid).
 * @param {object} lib parsed tasks/<eco>/<id>.json (with .file)
 */
export function validateLibrary(lib) {
  const errors = [];
  const where = lib.file ?? lib.library;
  const err = (m) => errors.push(`${where}: ${m}`);
  if (lib.schema !== 1) err('"schema" must be 1');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(lib.library ?? '')) err('"library" must be lowercase letters, digits and dashes');
  if (lib.file && path.basename(lib.file, '.json') !== lib.library) err(`file name must be ${lib.library}.json`);
  if (lib.file && lib.file.split('/')[1] !== lib.ecosystem) err('file must sit in the folder of its ecosystem');
  if (!isStr(lib.name)) err('"name" is required');
  if (!['npm', 'pypi'].includes(lib.ecosystem)) err('"ecosystem" must be npm or pypi');
  if (!isStr(lib.package)) err('"package" (the name written in the manifest) is required');
  if (!isVersion(lib.version)) err('"version" must be the current version, like "7.9.4"');
  if (!isDate(lib.checked)) err('"checked" must be a date (YYYY-MM-DD)');
  if (lib.deps != null && (typeof lib.deps !== 'object' || Array.isArray(lib.deps))) err('"deps" must be an object of package: version');
  if (!Array.isArray(lib.tasks) || lib.tasks.length === 0) {
    err('"tasks" must be a non-empty list');
    return errors;
  }
  const ids = new Set();
  for (const t of lib.tasks) {
    const label = `${where} › ${t?.id ?? '(no id)'}`;
    const terr = (m) => errors.push(`${label}: ${m}`);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(t.id ?? '')) terr('"id" must be lowercase letters, digits and dashes');
    if (ids.has(t.id)) terr('duplicate id');
    ids.add(t.id);
    if (!isStr(t.title) || t.title.length > 140) terr('"title" is required (at most 140 characters)');
    if (!isVersion(t.since)) terr('"since" must be the version that made the change');
    else if (isVersion(lib.version) && compareVersions(t.since, lib.version) > 0) terr(`"since" ${t.since} is newer than the library version ${lib.version}`);
    if (!isDate(t.released)) terr('"released" must be the release date of "since" (YYYY-MM-DD)');
    if (!KINDS.includes(t.kind)) terr(`"kind" must be one of ${KINDS.join(', ')}`);
    if (!t.source || !/^https:\/\//.test(t.source.url ?? '')) terr('"source.url" must be an https URL');
    if (!isStr(t.source?.quote) || t.source.quote.length < 20) terr('"source.quote" must quote the official source (20+ characters)');
    if (!LANGUAGES.includes(t.language)) terr(`"language" must be one of ${LANGUAGES.join(', ')}`);
    if (!isStr(t.prompt) || t.prompt.length < 30 || t.prompt.length > 700) terr('"prompt" must be 30 to 700 characters');
    else if (GIVEAWAY.test(t.prompt)) terr(`"prompt" gives the test away: "${GIVEAWAY.exec(t.prompt)[0]}"`);
    if (t.extraDeps != null && (typeof t.extraDeps !== 'object' || Array.isArray(t.extraDeps))) terr('"extraDeps" must be an object');
    if (t.starter != null && (!isStr(t.starter.file) || !isStr(t.starter.content) || !LANGUAGES.includes(t.starter.language))) {
      terr('"starter" needs file, language and content');
    }
    const okOld = checkPatterns(t.outdated, `${label} › outdated`, errors);
    const okNew = checkPatterns(t.current, `${label} › current`, errors);
    if (!okOld || !okNew) continue;
    // The prompt and starter code must not already contain the answer, either way.
    for (const [what, text, lang] of [
      ['prompt', t.prompt, 'text'],
      ['starter', t.starter?.content, t.starter?.language],
    ]) {
      if (!text) continue;
      const code = lang === 'text' ? text : gradableCode(`\`\`\`${lang}\n${text}\n\`\`\``, lang);
      for (const p of [...t.outdated, ...t.current]) {
        if (compile(p).test(code)) terr(`the ${what} already matches the pattern ${p.regex}`);
      }
    }
    const ex = t.examples ?? {};
    if (!Array.isArray(ex.outdated) || ex.outdated.length < 2) terr('"examples.outdated" needs at least 2 answers written with the old API');
    if (!Array.isArray(ex.current) || ex.current.length < 2) terr('"examples.current" needs at least 2 answers written with the current API');
    const task = { ...t, language: t.language };
    for (const [i, a] of (ex.outdated ?? []).entries()) {
      const g = gradeAnswer(task, a);
      if (g.verdict !== 'outdated') terr(`examples.outdated[${i}] is graded "${g.verdict}", expected "outdated"`);
    }
    for (const [i, a] of (ex.current ?? []).entries()) {
      const g = gradeAnswer(task, a);
      if (g.verdict !== 'current') terr(`examples.current[${i}] is graded "${g.verdict}"${g.match ? ` (matched ${g.match.pattern} on "${g.match.text}")` : ''}, expected "current"`);
    }
  }
  return errors;
}

/** Validate every library and check that task keys are unique. */
export function validateAll(libraries) {
  const errors = [];
  const seen = new Set();
  for (const lib of libraries) {
    errors.push(...validateLibrary(lib));
    if (seen.has(lib.library)) errors.push(`${lib.file}: library "${lib.library}" appears twice`);
    seen.add(lib.library);
  }
  return errors;
}
