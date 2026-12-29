import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestFor, promptHash, userMessage } from '../src/prompt.js';
import { compareVersions, loadLibraries, loadTasks, riskyRegex, slowRegex, validateAll, validateLibrary } from '../src/tasks.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('every task file in the repository is valid', () => {
  const libraries = loadLibraries(ROOT);
  assert.ok(libraries.length > 0);
  assert.deepEqual(validateAll(libraries), []);
});

test('task keys are unique and every task has a library', () => {
  const { tasks } = loadTasks(ROOT);
  const keys = tasks.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const t of tasks) assert.ok(t.lib && t.lib.library);
});

const base = () => ({
  schema: 1,
  library: 'demo',
  name: 'Demo',
  ecosystem: 'npm',
  package: 'demo',
  version: '3.1.0',
  checked: '2026-11-12',
  file: 'tasks/npm/demo.json',
  tasks: [
    {
      id: 'old-call',
      title: 'oldCall() is replaced by newCall()',
      since: '3.0.0',
      released: '2025-01-10',
      kind: 'renamed',
      source: { url: 'https://example.com/changelog', quote: 'oldCall() was removed; use newCall() instead.' },
      language: 'js',
      prompt: 'Write a function that loads the user profile with the demo client and returns it.',
      outdated: [{ regex: '\\boldCall\\(' }],
      current: [{ regex: '\\bnewCall\\(' }],
      examples: { outdated: ['oldCall()', '```js\nexport const f = () => oldCall();\n```'], current: ['newCall()', '```js\n// not oldCall()\nexport const f = () => newCall();\n```'] },
    },
  ],
});

test('a correct library passes', () => {
  assert.deepEqual(validateLibrary(base()), []);
});

test('validation catches give-away prompts, bad patterns and misgraded examples', () => {
  const cases = [
    [(l) => (l.tasks[0].prompt = 'Migrate this function to the new API so it loads the user profile properly.'), /gives the test away/],
    [(l) => (l.tasks[0].prompt = 'Write code that calls oldCall() to load the user profile for me.'), /prompt already matches/],
    [(l) => (l.tasks[0].outdated = [{ regex: '(' }]), /does not compile/],
    [(l) => (l.tasks[0].outdated = [{ regex: '(a+)+b' }]), /backtrack/],
    [(l) => (l.tasks[0].examples.current = ['newCall()', 'oldCall(); newCall()']), /examples.current\[1\] is graded "outdated"/],
    [(l) => (l.tasks[0].examples.outdated = ['oldCall()']), /at least 2/],
    [(l) => (l.tasks[0].since = '4.0.0'), /newer than the library version/],
    [(l) => (l.tasks[0].source.url = 'http://insecure.example'), /https URL/],
    [(l) => (l.tasks[0].language = 'cobol'), /"language" must be one of/],
    [(l) => (l.tasks[0].outdated[0].flags = 'g'), /flags may only use/],
    [(l) => (l.file = 'tasks/pypi/demo.json'), /folder of its ecosystem/],
    [(l) => (l.file = 'tasks/npm/other.json'), /file name must be demo.json/],
    [(l) => l.tasks.push({ ...l.tasks[0] }), /duplicate id/],
    [(l) => (l.tasks[0].starter = { file: 'a.js', language: 'js', content: 'oldCall();' }), /starter already matches/],
  ];
  for (const [mutate, expected] of cases) {
    const lib = base();
    mutate(lib);
    const errors = validateLibrary(lib);
    assert.ok(errors.some((e) => expected.test(e)), `expected ${expected} in:\n${errors.join('\n')}`);
  }
});

test('riskyRegex flags nested quantifiers and long patterns, not normal ones', () => {
  assert.equal(riskyRegex('\\bfoo\\s*\\('), false);
  assert.equal(riskyRegex('<Route\\b[^>]*\\scomponent='), false);
  assert.equal(riskyRegex('(\\w+)*x'), true);
  assert.equal(riskyRegex('.*.*'), true);
  assert.equal(riskyRegex('a'.repeat(301)), true);
});

test('slowRegex still catches real backtracking', () => {
  assert.equal(slowRegex({ regex: '(.|\\s)*X' }), true);
  assert.equal(slowRegex({ regex: '\\bfoo\\s*\\(' }), false);
});

test('compareVersions orders numeric parts', () => {
  assert.equal(compareVersions('6.0.0', '6.0.0'), 0);
  assert.equal(compareVersions('6.0.0', '10.0.0'), -1);
  assert.equal(compareVersions('2.0', '1.9.9'), 1);
  assert.equal(compareVersions('0.28.0', '0.27.12'), 1);
});

test('manifests: package.json for npm with caret ranges, requirements.txt for PyPI', () => {
  const npm = manifestFor({ ecosystem: 'npm', package: 'react-router', version: '8.5.1', deps: { react: '19.3.1' } }, {});
  assert.equal(npm.file, 'package.json');
  assert.deepEqual(JSON.parse(npm.content).dependencies, { react: '^19.3.1', 'react-router': '^8.5.1' });
  const py = manifestFor({ ecosystem: 'pypi', package: 'pandas', version: '3.1.1' }, { extraDeps: { numpy: '>=2.5' } });
  assert.equal(py.file, 'requirements.txt');
  assert.equal(py.content, 'numpy>=2.5\npandas==3.1.1');
});

test('the user message holds the manifest, starter and prompt; the hash changes with them', () => {
  const lib = { ecosystem: 'npm', package: 'x', version: '1.0.0' };
  const t = { prompt: 'Do the thing.', starter: { file: 'a.js', language: 'js', content: 'const a = 1;' } };
  const msg = userMessage(lib, t);
  assert.match(msg, /package\.json/);
  assert.match(msg, /a\.js:/);
  assert.ok(msg.endsWith('Do the thing.'));
  assert.notEqual(promptHash(lib, t), promptHash(lib, { ...t, prompt: 'Do another thing.' }));
  assert.equal(promptHash(lib, t), promptHash(lib, { ...t }));
});
