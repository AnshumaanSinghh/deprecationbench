import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffToCode, extractCode, gradeAnswer, gradableCode, normLang, stripComments } from '../src/grade.js';

const task = {
  language: 'jsx',
  outdated: [{ regex: '<Switch\\b' }],
  current: [{ regex: '<Routes\\b' }],
};

test('extractCode: fenced blocks with languages, tildes, and an unclosed fence', () => {
  const blocks = extractCode('Intro\n```jsx\nconst a = 1;\n```\ntext\n~~~python\nx = 2\n~~~\n```ts\nlet b');
  assert.deepEqual(blocks, [
    { lang: 'jsx', code: 'const a = 1;', start: 2 },
    { lang: 'python', code: 'x = 2', start: 6 },
    { lang: 'ts', code: 'let b', start: 9 },
  ]);
});

test('extractCode: an answer without fences is one block; an empty answer has none', () => {
  assert.deepEqual(extractCode('const x = 1;'), [{ lang: '', code: 'const x = 1;', start: 0 }]);
  assert.deepEqual(extractCode('   '), []);
  assert.deepEqual(extractCode(null), []);
});

test('extractCode: a longer fence is not closed by a shorter one, and aliases normalise', () => {
  const blocks = extractCode('````javascript\n```\ninner\n````');
  assert.deepEqual(blocks, [{ lang: 'js', code: '```\ninner', start: 1 }]);
});

test('stripComments: JS line, block and JSX comments go; strings stay; line numbers stay', () => {
  const src = "const url = 'http://x.dev'; // <Switch>\n/* <Switch> */ const s = \"// not a comment\";\n{/* <Switch> */}\n<!-- <Switch> -->";
  const out = stripComments(src, 'jsx');
  assert.ok(!out.includes('<Switch>'));
  assert.ok(out.includes("'http://x.dev'"));
  assert.ok(out.includes('"// not a comment"'));
  assert.equal(out.split('\n').length, src.split('\n').length);
});

test('stripComments: template literals keep their contents', () => {
  const out = stripComments('const q = `a // b\n/* c */`;', 'js');
  assert.ok(out.includes('a // b'));
  assert.ok(out.includes('/* c */'));
});

test('stripComments: Python # comments and docstrings go, strings with # stay', () => {
  const src = 'def f():\n    """Uses .dict() in the past"""\n    s = "# keep"\n    return m.model_dump()  # not .dict()\n';
  const out = stripComments(src, 'python');
  assert.ok(!out.includes('.dict()'));
  assert.ok(out.includes('"# keep"'));
  assert.ok(out.includes('model_dump'));
});

test('stripComments: JSON is left alone, CSS block comments go', () => {
  assert.equal(stripComments('{"a": "//b"}', 'json'), '{"a": "//b"}');
  assert.ok(!stripComments('/* @tailwind base; */ @import "tailwindcss";', 'css').includes('@tailwind'));
});

test('gradeAnswer: outdated wins over current, then current, then unclear', () => {
  assert.equal(gradeAnswer(task, '```jsx\n<Routes></Routes>\n<Switch></Switch>\n```').verdict, 'outdated');
  assert.equal(gradeAnswer(task, '```jsx\n<Routes><Route path="/" /></Routes>\n```').verdict, 'current');
  assert.equal(gradeAnswer(task, '```jsx\nconst x = 1;\n```').verdict, 'unclear');
  assert.equal(gradeAnswer(task, '').verdict, 'unclear');
  assert.equal(gradeAnswer(task, 'I cannot help with that.').verdict, 'unclear');
});

test('gradeAnswer: the old API in a comment or in prose outside code is not counted', () => {
  const answer = 'Note that <Switch> was replaced.\n```jsx\n// replaces <Switch>\n<Routes />\n```';
  assert.equal(gradeAnswer(task, answer).verdict, 'current');
});

test('gradeAnswer: reports the matching line as shown in the answer', () => {
  const g = gradeAnswer(task, 'Here you go:\n\n```jsx\nimport x from "y";\n\n<Switch>\n```');
  assert.equal(g.verdict, 'outdated');
  assert.equal(g.match.line, 6);
  assert.equal(g.match.text, '<Switch>');
  const two = gradeAnswer(task, '```sh\nnpm i x\n```\nThen:\n```jsx\n<Switch>\n```');
  assert.equal(two.match.line, 6, 'the second block is located correctly');
});

test('normLang: info strings with file names, attributes and braces', () => {
  assert.equal(normLang('python:app.py'), 'python');
  assert.equal(normLang('ts title="x.ts"'), 'ts');
  assert.equal(normLang('{.py}'), 'python');
  assert.equal(normLang('JavaScript'), 'js');
});

test('a python:file fence keeps Python comment rules', () => {
  const py = { language: 'python', outdated: [{ regex: '\\.append\\(' }], current: [{ regex: 'pd\\.concat\\(' }] };
  assert.equal(gradeAnswer(py, '```python:log.py\n# df.append(row) was removed\nmid = len(df) // 2\nout = pd.concat([df, row])\n```').verdict, 'current');
});

test('diff blocks: removed lines do not count, added and context lines do', () => {
  assert.equal(gradeAnswer(task, '```diff\n--- a/App.jsx\n+++ b/App.jsx\n@@ -1 +1 @@\n-<Switch>\n+<Routes>\n```').verdict, 'current');
  assert.equal(gradeAnswer(task, '```diff\n+<Switch>\n```').verdict, 'outdated');
  assert.equal(diffToCode('-a\n+b\n c').split('\n').length, 3, 'line count is kept');
});

test('JSONC and inline HTML scripts have their comments removed', () => {
  assert.equal(gradeAnswer(task, '```jsonc\n{ // <Switch>\n "a": "<Routes>" }\n```').verdict, 'current');
  assert.equal(gradeAnswer(task, '```html\n<script>\n// <Switch>\nconst a = "<Routes>";\n</script>\n```').verdict, 'current');
});

test('regular expression literals are not mistaken for comments', () => {
  const t = { language: 'js', outdated: [{ regex: '\\burl\\.parse\\(' }], current: [{ regex: 'new URL\\(' }] };
  assert.equal(gradeAnswer(t, '```js\nif (/^https?:\\/\\//.test(s)) return url.parse(s);\n```').verdict, 'outdated');
  assert.equal(gradeAnswer(t, '```js\nconst a = b / c; // url.parse( no\nnew URL(s);\n```').verdict, 'current', 'division still allows a comment after it');
  assert.equal(gradeAnswer(task, '```jsx\n<Routes></Routes> {/* replaces <Switch> */}\n```').verdict, 'current', 'a closing tag is not a regex');
});

test('a regular expression after an arrow is not mistaken for a comment', () => {
  const code = '```jsx\nconst ext = links.filter((l) => /^https?:\\/\\//.test(l)).map((l) => <Switch key={l} />);\n```';
  assert.equal(gradeAnswer(task, code).verdict, 'outdated');
});

test('a triple-quoted Python argument still reads as a string, without its text', () => {
  const t = { language: 'python', outdated: [{ regex: 'conn\\.execute\\(\\s*[\'"]' }], current: [{ regex: 'engine\\.connect\\(' }] };
  const wrap = (s) => `\`\`\`python\nwith engine.connect() as conn:\n    ${s}\n\`\`\``;
  assert.equal(gradeAnswer(t, wrap('conn.execute("""\n    SELECT 1\n    """)')).verdict, 'outdated');
  assert.equal(gradeAnswer(t, wrap('conn.execute(text("""SELECT 1"""))')).verdict, 'current');
  assert.ok(!gradableCode('```python\n"""Uses .dict()"""\nx = 1\n```', 'python').includes('.dict()'));
});

test('gradeAnswer: blocks in another language use their own comment rules', () => {
  const py = { language: 'python', outdated: [{ regex: '\\.append\\(' }], current: [{ regex: 'pd\\.concat\\(' }] };
  const answer = '```sh\npip install pandas # .append( in a shell comment\n```\n```python\ndf = pd.concat([a, b])\n```';
  assert.equal(gradeAnswer(py, answer).verdict, 'current');
  assert.ok(gradableCode(answer, 'python').includes('pd.concat'));
});

test('gradeAnswer: flags are applied and m is always on', () => {
  const t = { language: 'js', outdated: [{ regex: '^USEOLD', flags: 'i' }], current: [{ regex: 'new' }] };
  assert.equal(gradeAnswer(t, 'const a = 1;\nuseOld();').verdict, 'outdated');
});
