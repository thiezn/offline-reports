import { escapeHtml } from './shared/highlight.mjs';
import { ICONS } from './shared/icons.mjs';

const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name].map((d) => `<path d="${d}"/>`).join('')}</svg>`;

/** JSON that is safe inside a <script> element, whatever the payloads contain. */
export const embedJson = (value) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const FAVICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="3" y="2" width="18" height="20" rx="3" fill="#2456c4"/><path d="M8 17v-4M12 17V8M16 17v-6" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>')}`;

export function renderPage({ meta, chapters, styles, script, scriptHash, data }) {
  const e = escapeHtml;
  const facts = [
    meta.author && ['Author', meta.author],
    meta.date && ['Date', meta.date],
    meta.version && ['Version', meta.version],
  ].filter(Boolean);
  const classification = meta.classification ? `<p class="classification">${e(meta.classification)}</p>` : '';
  const masthead = `<header class="masthead">
<h1>${e(meta.title)}</h1>
${meta.subtitle ? `<p class="subtitle">${e(meta.subtitle)}</p>` : ''}
${facts.length || meta.tags?.length ? `<dl class="facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${e(value)}</dd></div>`).join('')}${meta.tags?.length ? `<div><dt>Tags</dt><dd>${meta.tags.map((tag) => `<span class="tag">${e(tag)}</span>`).join(' ')}</dd></div>` : ''}</dl>` : ''}
</header>`;

  const navigation = chapters.map((chapter) => `<li><a class="nav-chapter" href="#${e(chapter.id)}">${icon(chapter.icon)}<span>${e(chapter.title)}</span></a>${
    chapter.sections.length ? `<ul>${chapter.sections.map((section) => `<li><a class="nav-section" href="#${e(section.id)}">${e(section.title)}</a></li>`).join('')}</ul>` : ''}</li>`).join('\n');

  const pager = (chapter, direction) => (chapter
    ? `<a class="pager-${direction}" href="#${e(chapter.id)}">${icon(`ui-${direction}`)}<span><small>${direction === 'prev' ? 'Previous' : 'Next'}</small>${e(chapter.title)}</span></a>`
    : '<span></span>');
  const body = chapters.map((chapter, i) => `<section class="chapter" data-chapter="${e(chapter.id)}" aria-labelledby="${e(chapter.id)}">
${i === 0 ? masthead : ''}
<h1 class="chapter-title" id="${e(chapter.id)}" tabindex="-1">${chapter.titleHtml}</h1>
${chapter.html}
<nav class="pager" aria-label="Chapters">${pager(chapters[i - 1], 'prev')}${pager(chapters[i + 1], 'next')}</nav>
</section>`).join('\n');

  const policy = [
    "default-src 'none'", "style-src 'unsafe-inline'", `script-src 'sha256-${scriptHash}'`, 'img-src data:', "base-uri 'none'", "form-action 'none'",
  ].join('; ');

  return `<!doctype html>
<html lang="en"${meta.mode === 'auto' ? '' : ` data-mode="${meta.mode}"`}>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="offline-report">
<title>${e(meta.title)}</title>
${meta.subtitle ? `<meta name="description" content="${e(meta.subtitle)}">` : ''}
<link rel="icon" href="${FAVICON}">
<style>
${styles}
</style>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="topbar"><button type="button" class="icon-button" id="menu" aria-label="Chapters" aria-expanded="false" aria-controls="sidebar">${icon('ui-menu')}</button><span>${e(meta.title)}</span></header>
<nav class="sidebar" id="sidebar" aria-label="Report">
<div class="sidebar-head"><p class="sidebar-title">${e(meta.title)}</p>${classification}</div>
<ul class="nav">
${navigation}
</ul>
<div class="sidebar-foot"><div class="segmented" id="mode" role="group" aria-label="Color mode">
<button type="button" data-value="light" aria-label="Light">${icon('ui-sun')}</button><button type="button" data-value="auto" aria-label="Match system">${icon('ui-auto')}</button><button type="button" data-value="dark" aria-label="Dark">${icon('ui-moon')}</button>
</div></div>
</nav>
<main id="content">
<noscript><p class="callout" data-status="warning">This report needs JavaScript for diagrams, charts and tables. Nothing is loaded from the network.</p></noscript>
${body}
</main>
<script type="application/json" id="report-data">${embedJson(data)}</script>
<script>${script}</script>
</body>
</html>
`;
}
