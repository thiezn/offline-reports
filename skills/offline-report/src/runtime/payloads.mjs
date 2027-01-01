import { highlightLines, parseLineRanges } from '../shared/highlight.mjs';
import { walkPath } from '../shared/pointer.mjs';
import { copyText, h, iconButton, iconSvg } from './dom.mjs';

/** Parsed contents of the embedded data element. */
export const REPORT = JSON.parse(document.getElementById('report-data').textContent);

export const readSource = ({ ds, path }) => walkPath(REPORT.datasets[ds], path);

const LANGUAGE_LABELS = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', bash: 'Bash', yaml: 'YAML', dockerfile: 'Dockerfile', text: 'Text', go: 'Go', java: 'Java', rust: 'Rust', log: 'Log', diff: 'Diff' };

function payloadText(payload, row) {
  const value = payload.text ?? (payload.row ? walkPath(row, payload.row) : readSource(payload));
  return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
}

let viewerCount = 0;

/** Tabbed viewer for raw content. Nothing is highlighted until its tab is opened. */
export function payloadViewer(payloads, row) {
  const id = `viewer-${++viewerCount}`;
  const body = h('div', { class: 'viewer-body', role: payloads.length > 1 ? 'tabpanel' : undefined, id: `${id}-body` });
  const language = h('span', { class: 'viewer-lang' });
  let current = '';
  const copy = iconButton('ui-copy', 'Copy', async () => {
    const ok = await copyText(current);
    copy.replaceChildren(iconSvg(ok ? 'ui-check' : 'ui-close'));
    setTimeout(() => copy.replaceChildren(iconSvg('ui-copy')), 1400);
  });
  const wrap = iconButton('ui-wrap', 'Wrap long lines', () => {
    wrap.setAttribute('aria-pressed', body.classList.toggle('is-wrapped'));
  }, { 'aria-pressed': 'true' });
  body.classList.add('is-wrapped');

  const tabs = payloads.map((payload, i) => h('button', {
    type: 'button', role: payloads.length > 1 ? 'tab' : undefined, class: 'viewer-tab', 'aria-controls': `${id}-body`, title: payload.title, onclick: () => open(i),
  }, payload.title));

  function open(index) {
    const payload = payloads[index];
    tabs.forEach((tab, i) => {
      if (payloads.length < 2) return;
      tab.setAttribute('aria-selected', i === index);
      tab.tabIndex = i === index ? 0 : -1;
    });
    current = payloadText(payload, row);
    language.textContent = LANGUAGE_LABELS[payload.lang] ?? payload.lang.toUpperCase();
    const marked = parseLineRanges(payload.lines);
    const lines = highlightLines(current, payload.lang);
    const code = h('code', {
      html: lines.map((line, i) => `<span class="ln${marked.has(i + 1) ? ' is-marked' : ''}">${line || ' '}</span>`).join(''),
    });
    code.style.setProperty('--digits', String(lines.length).length);
    body.replaceChildren(h('pre', { tabindex: 0 }, code));
    body.scrollTop = 0;
    const first = Math.min(...marked);
    if (first > 12) requestAnimationFrame(() => (body.scrollTop = code.children[first - 4]?.offsetTop ?? 0));
  }
  open(0);
  const list = h('div', { class: 'viewer-tabs', role: payloads.length > 1 ? 'tablist' : undefined }, tabs);
  if (payloads.length > 1) enableTabKeys(list, tabs);
  return h('div', { class: 'viewer' }, h('div', { class: 'viewer-head' }, list, language, wrap, copy), body);
}

/** Arrow keys, Home and End move between tabs. */
export function enableTabKeys(list, tabs) {
  list.addEventListener('keydown', (event) => {
    const at = tabs.indexOf(document.activeElement);
    const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined || at < 0) return;
    event.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    tab.focus();
    tab.click();
  });
}

/** Opens a payload from a link in the prose. */
export function openPayloadDialog(payload) {
  const dialog = h('dialog', { class: 'payload-dialog', 'aria-label': payload.title }, h('div', { class: 'dialog-head' },
    h('strong', {}, payload.title), iconButton('ui-close', 'Close', () => dialog.close())), payloadViewer([payload]));
  dialog.addEventListener('click', (event) => event.target === dialog && dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
