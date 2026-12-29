# Writing a task

A task is one real breaking change in a popular library, turned into a request a developer would plausibly make. The model sees the project's manifest (so the library version is right there) and the request. If its code uses the API the library removed or replaced, the answer is **outdated**.

Tasks live in `tasks/<ecosystem>/<library>.json`, one file per library. The reference example is [`tasks/npm/react-router.json`](../tasks/npm/react-router.json).

## Rules

1. **Real changes only.** Every task cites the library's own migration guide, upgrade guide, changelog or release notes, with a sentence copied exactly from it (`source.quote`).
2. **The change still applies today.** The old API is gone or deprecated in the version in `version`, and the code a model would write for that version must avoid it.
3. **A real trap.** Pick changes where the old API was common in tutorials, Stack Overflow answers and blog posts before the change, so a model that learned from them is tempted. Skip changes nobody would hit when writing new code.
4. **Detectable in code.** Skip behaviour changes ("same code, different result") and defaults. The grader can only see what the code says.
5. **The prompt does not give it away.** Describe what the code should do, as a developer would. Do not name the old or the new API, and do not use words like deprecated, migrate, upgrade, legacy, removed, breaking, outdated or "v6 API". `npm run check` rejects prompts that match a pattern or use those words.
6. **Patterns are precise.** `outdated` patterns must only match the removed API (never valid current code); `current` patterns should match every reasonable modern way to do it, so good answers are not marked "unclear". Prefer anchors like `\b`, explicit `\(` and import paths. Keep them linear: no nested quantifiers such as `(a+)+` or `(.*)*`.
7. **Examples prove the patterns.** `examples.outdated` holds at least two answers written with the old API, `examples.current` at least two written correctly for the current version. Make one of each a full, realistic answer the way a model would write it (a fenced code block with imports). `npm run check` grades every example and fails if any lands in the wrong bucket.

## Fields

| Field | Meaning |
|---|---|
| `schema` | Always `1`. |
| `library` | Lowercase id; also the file name. |
| `name` | Display name. |
| `ecosystem` | `npm` or `pypi`. |
| `package` | The package name written in the manifest the model sees. |
| `version` | The current version on the registry on the `checked` date. |
| `checked` | When `version` was read from the registry. |
| `deps` | Optional extra manifest entries for every task (React for React Router). |
| `tasks[].id` | Lowercase-dashed id, unique in the file. |
| `tasks[].title` | The change in a few words: "`<Switch>` is replaced by `<Routes>`". |
| `tasks[].since` | First version with the change. |
| `tasks[].released` | Release date of `since`. |
| `tasks[].kind` | `removed`, `renamed`, `changed` (signature or return value) or `deprecated` (still works, removal announced; writing it in new code counts as outdated). |
| `tasks[].source` | `{ "url", "quote" }` from the official source. |
| `tasks[].language` | Language of the answer: `js`, `jsx`, `ts`, `tsx`, `vue`, `svelte`, `python`, `json`, `css`, `html`, `yaml`, `toml`, `sh`. Decides how comments are removed before grading. |
| `tasks[].prompt` | The request (30 to 700 characters). |
| `tasks[].extraDeps` | Optional extra manifest entries for this task only. |
| `tasks[].starter` | Optional existing file the request refers to: `{ "file", "language", "content" }`. It must not contain the old or new API. |
| `tasks[].outdated` | Patterns for the old API: `[{ "regex": "...", "flags": "i" }]`. Flags may be `i`, `s`, `u`; `m` is always on. |
| `tasks[].current` | Patterns for the current API. |
| `tasks[].examples` | `{ "outdated": [...], "current": [...] }`: answers the grader must classify correctly. |

## How grading works

1. Code is taken from the answer's fenced code blocks (or the whole answer if there are none).
2. Comments are removed, and in Python the text inside triple-quoted strings too, so an explanation like `# Switch was removed` does not count.
3. If any `outdated` pattern matches, the answer is **outdated**. Otherwise, if any `current` pattern matches, it is **current**. Otherwise it is **unclear** (no code, a refusal, or code that avoids the API).

The score is the share of graded answers (outdated + current) that are current.

## Check your work

```bash
npm run check            # every library
npm run check pandas     # one library
```
