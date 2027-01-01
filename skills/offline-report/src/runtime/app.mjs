import { enableTabKeys, openPayloadDialog, REPORT } from './payloads.mjs';
import { copyText, h, iconButton, iconSvg } from './dom.mjs';
import { MOUNTED, mountBlock } from './player.mjs';

const chapters = [...document.querySelectorAll('.chapter')];
const chapterLinks = [...document.querySelectorAll('.nav-chapter')];
const sectionLinks = [...document.querySelectorAll('.nav-section')];
const targetOf = (link) => decodeURIComponent(link.hash.slice(1));
let active = null;

function activateChapter(chapter) {
  if (chapter === active) return;
  active = chapter;
  for (const other of chapters) other.hidden = other !== chapter;
  for (const link of chapterLinks) {
    const current = targetOf(link) === chapter.dataset.chapter;
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  chapter.querySelectorAll('[data-block]').forEach(mountBlock);
  for (const [, player] of MOUNTED) player.stop?.();
}

/** Blocks above the target can still be taking their final height, so follow it for a moment, until the reader does something. */
let following;
function scrollToStay(element, chapter) {
  const mine = following = new ResizeObserver(() => element.scrollIntoView({ block: 'start' }));
  element.scrollIntoView({ block: 'start' });
  mine.observe(chapter);
  setTimeout(() => mine.disconnect(), 1000);
}
for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(type, () => following?.disconnect(), { passive: true, capture: true });

/** Resolves `#chapter`, `#section`, `#block` and `#block@step`. */
function navigate(hash, { scroll = true } = {}) {
  const [, id, step] = /^(.*?)(?:@(\d+))?$/.exec(hash);
  const element = id ? document.getElementById(id) : null;
  const chapter = element?.closest('.chapter') ?? chapters[0];
  activateChapter(chapter);
  closeMenu();
  following?.disconnect();
  if (step) MOUNTED.get(id)?.go?.(Number(step) - 1);
  if (!scroll) return;
  // Opening a tab may be needed to reveal the target.
  const panel = element?.closest('[role="tabpanel"][hidden]');
  if (panel) document.getElementById(panel.getAttribute('aria-labelledby')).click();
  if (!element || element.classList.contains('chapter-title')) scrollTo({ top: 0 });
  else scrollToStay(element, chapter);
  if (element?.matches('h1, .block')) element.focus({ preventScroll: true });
  trackSection();
}

function openImageDialog(image) {
  const dialog = h('dialog', { class: 'image-dialog', 'aria-label': image.alt || 'Image', onclick: () => dialog.close(), onclose: () => dialog.remove() },
    image.cloneNode(), iconButton('ui-close', 'Close'));
  document.body.append(dialog);
  dialog.showModal();
}

document.addEventListener('click', (event) => {
  const payload = event.target.closest('.payload-link');
  if (payload) return openPayloadDialog(REPORT.links[payload.dataset.payload]);
  const zoom = event.target.closest('.image-zoom');
  if (zoom) return openImageDialog(zoom.firstElementChild);
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return undefined;
  if (link.classList.contains('skip')) return undefined;
  event.preventDefault();
  const hash = targetOf(link);
  if (location.hash !== `#${hash}`) history.pushState(null, '', `#${encodeURI(hash)}`);
  return navigate(hash);
});
addEventListener('popstate', () => navigate(decodeURIComponent(location.hash.slice(1))));
addEventListener('hashchange', () => navigate(decodeURIComponent(location.hash.slice(1))));

/* Highlight the section being read. */
function trackSection() {
  let current = null;
  for (const link of sectionLinks) {
    const heading = document.getElementById(targetOf(link));
    if (heading.closest('.chapter') === active && heading.getBoundingClientRect().top < 120) current = link;
  }
  for (const link of sectionLinks) link.classList.toggle('is-current', link === current);
}
addEventListener('scroll', trackSection, { passive: true });

/* Chapter drawer on small screens. */
const menu = document.getElementById('menu');
function closeMenu() {
  document.body.classList.remove('has-menu');
  menu.setAttribute('aria-expanded', 'false');
}
menu.addEventListener('click', () => menu.setAttribute('aria-expanded', document.body.classList.toggle('has-menu')));
document.getElementById('content').addEventListener('click', closeMenu);
addEventListener('keydown', (event) => event.key === 'Escape' && closeMenu());

/* Color mode. Storage can be unavailable for local files; the choice then lasts for this visit. */
const root = document.documentElement;
const modeButtons = [...document.querySelectorAll('#mode button')];
const storage = {
  get: () => {
    try {
      return localStorage.getItem('offline-report-mode');
    } catch {
      return null;
    }
  },
  set: (value) => {
    try {
      localStorage.setItem('offline-report-mode', value);
    } catch { /* nothing to do */ }
  },
};
function setMode(mode) {
  if (mode === 'auto') delete root.dataset.mode;
  else root.dataset.mode = mode;
  for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.value === mode);
}
setMode(storage.get() ?? root.dataset.mode ?? 'auto');
for (const button of modeButtons) {
  button.addEventListener('click', () => {
    setMode(button.dataset.value);
    storage.set(button.dataset.value);
  });
}

/* Static parts of the prose that gain behaviour. */
for (const tabs of document.querySelectorAll('.tabs')) {
  const buttons = [...tabs.querySelectorAll(':scope > .tablist > [role="tab"]')];
  const panels = [...tabs.querySelectorAll(':scope > [role="tabpanel"]')];
  buttons.forEach((button, index) => button.addEventListener('click', () => {
    buttons.forEach((other, i) => {
      other.setAttribute('aria-selected', i === index);
      other.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }));
  enableTabKeys(tabs.querySelector('.tablist'), buttons);
}
for (const code of document.querySelectorAll('.code')) {
  const button = iconButton('ui-copy', 'Copy', async () => {
    const ok = await copyText(code.querySelector('code').textContent);
    button.replaceChildren(iconSvg(ok ? 'ui-check' : 'ui-close'));
    setTimeout(() => button.replaceChildren(iconSvg('ui-copy')), 1400);
  });
  code.append(button);
}

/* Printing shows every chapter and tab, so all blocks have to exist and be measured first. */
let concealed = [];
addEventListener('beforeprint', () => {
  concealed = [...document.querySelectorAll('.chapter[hidden], [role="tabpanel"][hidden]')];
  concealed.forEach((element) => (element.hidden = false));
  document.querySelectorAll('[data-block]').forEach(mountBlock);
});
addEventListener('afterprint', () => concealed.forEach((element) => (element.hidden = true)));

root.classList.add('is-ready');
navigate(decodeURIComponent(location.hash.slice(1)));
// The browser does its own fragment scrolling while loading; settle on ours afterwards.
addEventListener('load', () => location.hash && navigate(decodeURIComponent(location.hash.slice(1))));
