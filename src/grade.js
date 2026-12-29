// Grade a model's answer to a task.
//
//   outdated  the code uses the API the library removed or replaced (any `outdated` pattern matches)
//   current   it uses the replacement (a `current` pattern matches, no `outdated` one does)
//   unclear   neither: no code, a refusal, or code that avoids the API entirely
//
// Only code is graded: fenced code blocks when the answer has them, otherwise the
// whole answer. Comments are removed first, so "// Switch was removed in v6" in a
// comment is not counted against the model. In Python, the text inside triple-quoted
// strings (docstrings) is removed too; the quotes stay, so execute("""...""") still
// reads as a call with a string argument. In a diff, only the added and unchanged lines count.

const HASH = new Set(['python', 'yaml', 'toml', 'sh', 'bash', 'zsh', 'dockerfile', 'ini', 'conf', 'requirements', 'text', 'txt', 'properties', 'env', 'dotenv', 'makefile']);
const CSS = new Set(['css']);
const NONE = new Set(['json']);
const DIFF = new Set(['diff', 'patch']);
// Markup that can hold <script>/<style> code and <!-- --> comments.
const MARKUP = new Set(['html', 'xml', 'svg', 'vue', 'svelte', 'astro', 'jsx', 'tsx']);

const ALIASES = {
  javascript: 'js',
  typescript: 'ts',
  python3: 'python',
  py: 'python',
  node: 'js',
  react: 'jsx',
  shell: 'sh',
  console: 'sh',
  shellscript: 'sh',
  yml: 'yaml',
  jsonc: 'jsonc',
  json5: 'jsonc',
  htm: 'html',
};

/** Language of a fence info string: "python", "python:app.py", "ts title=x.ts", "{.python}". */
export function normLang(lang) {
  const l = String(lang ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[{.]+/, '')
    .split(/[\s{}:,;]/)[0];
  return ALIASES[l] ?? l;
}

/**
 * Fenced code blocks of a Markdown answer. An unclosed fence (a truncated answer)
 * runs to the end. With no fences, the whole answer is one block.
 * `start` is the 0-based line of the answer where the block's code begins.
 * @returns {{ lang: string, code: string, start: number }[]}
 */
export function extractCode(answer) {
  const text = String(answer ?? '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const blocks = [];
  let open = null;
  lines.forEach((line, i) => {
    if (open) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
        blocks.push({ lang: open.lang, code: open.body.join('\n'), start: open.start });
        open = null;
      } else open.body.push(line);
      return;
    }
    const start = /^\s*(`{3,}|~{3,})\s*([^`]*)$/.exec(line);
    if (start) open = { fence: start[1], lang: normLang(start[2]), body: [], start: i + 1 };
  });
  if (open) blocks.push({ lang: open.lang, code: open.body.join('\n'), start: open.start });
  if (blocks.length === 0) return text.trim() ? [{ lang: '', code: text, start: 0 }] : [];
  return blocks;
}

// Keep newlines so line numbers survive; replace removed text with spaces.
const blank = (s) => s.replace(/[^\n]/g, ' ');

/** In a unified diff keep added and unchanged lines (without their marker); blank the rest. */
export function diffToCode(code) {
  return code
    .split('\n')
    .map((l) => {
      if (/^(\+\+\+|---)(\s|$)/.test(l) || /^@@/.test(l) || /^(diff |index |new file|deleted file)/.test(l)) return '';
      if (l.startsWith('-')) return '';
      if (l.startsWith('+') || l.startsWith(' ')) return l.slice(1);
      return l;
    })
    .join('\n');
}

/** Remove comments (and the text of Python docstrings) without touching string contents. */
export function stripComments(code, lang) {
  const l = normLang(lang);
  if (NONE.has(l)) return code;
  if (CSS.has(l)) return code.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (HASH.has(l)) return stripHash(code, l === 'python');
  // JS, TS, JSX, Vue, Svelte, HTML (inline scripts), JSONC, Java, Go, Rust, C#...
  return stripCLike(code, MARKUP.has(l));
}

// Characters and keywords after which a "/" starts a regular expression literal, not division.
// Not a bare < or >: in JSX and markup a "/" after them closes a tag (</div>), it does not start a
// regex. An arrow (=>) is the exception.
const REGEX_BEFORE = /(?:[(,=:[!&|?{};+\-*%~^]|=>)$/;
const REGEX_KEYWORD = /\b(return|typeof|case|do|else|in|of|void|yield|await|delete|throw|new)$/;

function stripCLike(code, markup) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    const d = code[i + 1];
    if (markup && code.startsWith('<!--', i)) {
      const end = code.indexOf('-->', i + 4);
      const stop = end < 0 ? n : end + 3;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '/' && d === '/') {
      const end = code.indexOf('\n', i);
      const stop = end < 0 ? n : end;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '/' && d === '*') {
      const end = code.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '/' && isRegexStart(out)) {
      // A regular expression literal: copy it whole, so "//" inside it is not a comment.
      let j = i + 1;
      let inClass = false;
      while (j < n && code[j] !== '\n') {
        if (code[j] === '\\') j++;
        else if (code[j] === '[') inClass = true;
        else if (code[j] === ']') inClass = false;
        else if (code[j] === '/' && !inClass) break;
        j++;
      }
      if (j < n && code[j] === '/') {
        out += code.slice(i, j + 1);
        i = j + 1;
      } else {
        out += c;
        i++;
      }
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && code[j] !== c) {
        if (code[j] === '\\') j++;
        else if (c !== '`' && code[j] === '\n') break; // unterminated: stop at the line end
        j++;
      }
      out += code.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function isRegexStart(before) {
  const t = before.replace(/\s+$/, '');
  if (t === '') return true;
  return REGEX_BEFORE.test(t) || REGEX_KEYWORD.test(t);
}

function stripHash(code, python) {
  let out = '';
  let i = 0;
  const n = code.length;
  while (i < n) {
    const c = code[i];
    if (python && (code.startsWith('"""', i) || code.startsWith("'''", i))) {
      const q = code.slice(i, i + 3);
      const end = code.indexOf(q, i + 3);
      const stop = end < 0 ? n : end;
      out += q + blank(code.slice(i + 3, stop)) + (end < 0 ? '' : q);
      i = end < 0 ? n : end + 3;
    } else if (c === '#') {
      const end = code.indexOf('\n', i);
      const stop = end < 0 ? n : end;
      out += blank(code.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && code[j] !== c && code[j] !== '\n') {
        if (code[j] === '\\') j++;
        j++;
      }
      out += code.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function compile(pattern) {
  const flags = [...new Set(`m${pattern.flags ?? ''}`.split(''))].join('');
  return new RegExp(pattern.regex, flags);
}

/**
 * The graded code (comments removed, blocks joined by a blank line) and, for each
 * block, where it starts in the joined code and in the original answer.
 */
export function gradable(answer, taskLanguage) {
  const parts = [];
  let line = 0;
  for (const b of extractCode(answer)) {
    const generic = !b.lang || b.lang === 'text' || b.lang === 'txt' || b.lang === 'plaintext';
    let code = b.code;
    let lang = generic ? taskLanguage : b.lang;
    if (DIFF.has(b.lang)) {
      code = diffToCode(code);
      lang = taskLanguage;
    }
    parts.push({ code: stripComments(code, lang), joinedStart: line, answerStart: b.start });
    line += code.split('\n').length + 1;
  }
  return { code: parts.map((p) => p.code).join('\n\n'), parts };
}

/** The code we grade, with comments removed. */
export function gradableCode(answer, taskLanguage) {
  return gradable(answer, taskLanguage).code;
}

function findMatch(patterns, code, parts) {
  for (const p of patterns) {
    const m = compile(p).exec(code);
    if (!m) continue;
    const joinedLine = code.slice(0, m.index).split('\n').length - 1; // 0-based
    const text = code.split('\n')[joinedLine].trim();
    let part = parts[0];
    for (const q of parts) if (q.joinedStart <= joinedLine) part = q;
    return {
      pattern: p.regex,
      line: part.answerStart + (joinedLine - part.joinedStart) + 1, // 1-based line in the answer as shown
      text: text.length > 240 ? `${text.slice(0, 240)}…` : text,
    };
  }
  return null;
}

/**
 * @param {{ outdated: {regex:string, flags?:string}[], current: {regex:string, flags?:string}[], language: string }} task
 * @param {string} answer
 * @returns {{ verdict: 'outdated'|'current'|'unclear', match: null | { pattern: string, line: number, text: string } }}
 */
export function gradeAnswer(task, answer) {
  const { code, parts } = gradable(answer, task.language);
  if (!code.trim()) return { verdict: 'unclear', match: null };
  const old = findMatch(task.outdated, code, parts);
  if (old) return { verdict: 'outdated', match: old };
  const now = findMatch(task.current, code, parts);
  if (now) return { verdict: 'current', match: now };
  return { verdict: 'unclear', match: null };
}
