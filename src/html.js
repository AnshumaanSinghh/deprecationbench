// Small HTML helpers shared by the site builder. Every value from tasks or model
// answers goes through esc(); model answers are untrusted text.

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Inline `code` in task titles and prompts, everything else escaped. */
export function inline(text) {
  return esc(text).replace(/`([^`]+)`/g, '<code>$1</code>');
}

export const pct = (x, digits = 0) => (x == null ? '–' : `${(x * 100).toFixed(digits)}%`);

export function page({ title, description, depth = 0, body, canonical, active = '', baseHref = null }) {
  const up = depth ? '../'.repeat(depth) : '';
  const nav = [
    ['index.html', 'Leaderboard', 'home'],
    ['tasks/index.html', 'Tasks', 'tasks'],
    ['methodology.html', 'Methodology', 'method'],
  ]
    .map(([href, label, key]) => `<a href="${up}${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${baseHref ? `<base href="${esc(baseHref)}">` : ''}
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : ''}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''}
<meta property="og:image" content="https://anshumaansinghh.github.io/deprecationbench/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${up}assets/site.css">
<script src="${up}assets/site.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
<a class="brand" href="${up}index.html"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M4 12h7M4 18h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M17 4l4 4M21 4l-4 4" stroke="var(--bad)" stroke-width="2.2" stroke-linecap="round"/></svg><span>DeprecationBench</span></a>
<nav aria-label="Site">${nav}<button class="theme" type="button" aria-label="Switch light or dark theme" title="Theme">◐</button></nav>
</div></header>
<main id="main" class="wrap">
${body}
</main>
<footer class="foot"><div class="wrap">
<p>DeprecationBench · MIT · by <a href="https://github.com/AnshumaanSinghh">Anshumaan Singh</a> · <a href="https://github.com/AnshumaanSinghh/deprecationbench">Source, tasks and every raw answer on GitHub</a></p>
</div></footer>
</body>
</html>
`;
}
