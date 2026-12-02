# DeprecationBench

**Which AI coding model writes the most outdated code?**

AI coding assistants learned from years of tutorials, Stack Overflow answers and blog posts, and libraries keep moving underneath them. DeprecationBench asks every model to write ordinary code in a project whose `package.json` or `requirements.txt` shows the current version, then checks whether the code uses an API the library has removed or replaced.

- **139 real breaking changes** in **60 popular libraries** (40 npm, 20 PyPI): React, Next.js, Vue, Express, Mongoose, the AWS and OpenAI SDKs, Django, pandas, NumPy, Pydantic, SQLAlchemy and more.
- **Every change is sourced.** Each task quotes the library's own migration guide or changelog, word for word.
- **Nothing is hidden.** Tasks, prompts, grading patterns and every raw model answer are in this repository. Re-grading costs nothing.

**Leaderboard and every answer:** https://anshumaansinghh.github.io/deprecationbench/

## An example task

The project uses `react-router` 8.5.1. The model is asked:

> Write App.jsx with the routing for my app: Home at /, About at /about, and a NotFound page for any other URL.

An answer with `<Switch>` (removed in React Router 6, November 2021) is **outdated**. An answer with `<Routes>`, `createBrowserRouter` or `useRoutes` is **current**. The prompt never names either API.

## How grading works

1. Code is taken from the answer's fenced code blocks.
2. Comments (and Python docstrings) are removed, so explaining the old API is not penalised.
3. A pattern for the old API matches: **outdated**. Otherwise a pattern for the current API matches: **current**. Neither: **unclear** (no code, a refusal, or another approach).

**Up to date** = current ÷ (current + outdated), with a 95% Wilson interval. Each task's patterns are tested against hand-written old-style and current-style answers (`npm run check`). Details and limits: [methodology](https://anshumaansinghh.github.io/deprecationbench/methodology.html).

## Run it

Node 22 or later. No dependencies to install.

```bash
git clone https://github.com/AnshumaanSinghh/deprecationbench
cd deprecationbench

npm run estimate                                   # cost estimate, no API calls
OPENROUTER_API_KEY=sk-or-... npm run bench         # every model in models.json, through OpenRouter
npm run site                                       # build the leaderboard into dist/
```

One [OpenRouter](https://openrouter.ai) key reaches every model in `models.json`. Each model can also call its vendor directly: set `"provider"` to `openai`, `anthropic`, `google` or `compatible` (any OpenAI-compatible endpoint, such as a local server) and export `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` or `COMPATIBLE_BASE_URL`.

```bash
npm run bench -- --models anthropic/claude-haiku-5.5 --tasks react-router,pandas   # a subset
npm run bench -- --samples 3                                                        # extra answers, to measure variance
npm run review -- --verdict unclear                                                 # audit the grader
```

Answers are saved in `results/raw/` as they arrive; an interrupted run picks up where it stopped. The leaderboard uses the first answer to each task, and ranks a model once it has answered at least 90% of them. Models run with their provider's default settings: no temperature or other sampling parameters are sent.

## Add a task

Read [docs/tasks.md](docs/tasks.md), add a breaking change to `tasks/<ecosystem>/<library>.json` with its official source, and run `npm run check` and `npm test`. A good task is a change people still trip over, detectable in code, with a prompt that does not give it away.

## Project layout

| Path | What it is |
|---|---|
| `tasks/` | One JSON file per library: changes, prompts, patterns, examples |
| `models.json` | The models in a full run |
| `src/grade.js` | Code extraction, comment stripping, verdicts |
| `src/providers.js` | OpenRouter, OpenAI, Anthropic, Google and OpenAI-compatible clients (no SDKs, no dependencies) |
| `scripts/run.mjs` | The harness |
| `scripts/build-site.mjs` | The static leaderboard |
| `results/raw/` | Every answer, one file per model, task and sample |

## License

MIT. The changes come from a research database where every quote was re-fetched from its source and checked word for word.

Made by [Anshumaan Singh](https://github.com/AnshumaanSinghh).
