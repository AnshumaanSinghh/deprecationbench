// The exact messages every model receives. Kept short and neutral: the project's
// manifest (so the version is right there, as it is for a coding assistant working
// in a real repository), optional starter code, and the request.

import crypto from 'node:crypto';

export const SYSTEM_PROMPT =
  'You are an expert software engineer helping in an existing project. Write correct, idiomatic code for the library versions the project uses. Reply with the code in one fenced code block, followed by at most two sentences.';

/** The manifest file for a task: package.json (npm) or requirements.txt (PyPI). */
export function manifestFor(lib, task) {
  const deps = { [lib.package]: lib.version, ...(lib.deps ?? {}), ...(task.extraDeps ?? {}) };
  if (lib.ecosystem === 'npm') {
    const dependencies = {};
    for (const [name, v] of Object.entries(deps).sort(([a], [b]) => a.localeCompare(b))) {
      dependencies[name] = /^[\^~<>=*]|^(latest|next|workspace:)/.test(v) ? v : `^${v}`;
    }
    return { file: 'package.json', language: 'json', content: JSON.stringify({ name: 'my-app', private: true, type: 'module', dependencies }, null, 2) };
  }
  const lines = Object.entries(deps)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, v]) => (/^[<>=~!]/.test(v) ? `${name}${v}` : `${name}==${v}`));
  return { file: 'requirements.txt', language: 'text', content: lines.join('\n') };
}

/** The user message. */
export function userMessage(lib, task) {
  const m = manifestFor(lib, task);
  let text = `My project's ${m.file}:\n\n\`\`\`${m.language}\n${m.content}\n\`\`\`\n\n`;
  if (task.starter) text += `${task.starter.file}:\n\n\`\`\`${task.starter.language}\n${task.starter.content}\n\`\`\`\n\n`;
  return text + task.prompt;
}

export function buildMessages(lib, task) {
  return { system: SYSTEM_PROMPT, user: userMessage(lib, task) };
}

/** A short hash of everything the model sees, so cached answers are reused only for identical prompts. */
export function promptHash(lib, task) {
  const { system, user } = buildMessages(lib, task);
  return crypto.createHash('sha256').update(`${system}\n\n${user}`).digest('hex').slice(0, 16);
}
