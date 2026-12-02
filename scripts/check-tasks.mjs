#!/usr/bin/env node
// Validate the task files.
//
//   node scripts/check-tasks.mjs [library ...]
//
// Checks the schema, that every pattern compiles and cannot backtrack badly, that the
// prompt does not give the answer away, and that the grader puts every example answer
// in the right bucket (old-API examples "outdated", current-API examples "current").

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibraries, validateAll } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);
const libraries = loadLibraries(ROOT).filter((l) => only.length === 0 || only.includes(l.library));
const errors = validateAll(libraries);
for (const e of errors) console.log(`✗ ${e}`);
const tasks = libraries.reduce((n, l) => n + (l.tasks?.length ?? 0), 0);
const eco = (e) => libraries.filter((l) => l.ecosystem === e).length;
console.log(`${errors.length ? '✗' : '✓'} ${libraries.length} libraries (${eco('npm')} npm, ${eco('pypi')} PyPI), ${tasks} tasks, ${errors.length} problem(s)`);
process.exit(errors.length ? 1 : 0);
