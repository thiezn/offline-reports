import { ICONS } from '../shared/icons.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';

function fill(element, props, children) {
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null) continue;
    if (name.startsWith('aria-')) {
      element.setAttribute(name, String(value)); // ARIA states spell out "true" and "false"
      continue;
    }
    if (value === false) continue;
    if (name === 'html') element.innerHTML = value; // only ever builder output, which is escaped
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'class') element.setAttribute('class', value);
    else element.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children.flat(3)) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}

/** Creates HTML. Strings become text nodes, so data can never turn into markup. */
export const h = (tag, props, ...children) => fill(document.createElement(tag), props, children);
/** Creates SVG. */
export const s = (tag, props, ...children) => fill(document.createElementNS(SVG_NS, tag), props, children);

export const iconPaths = (name) => (ICONS[name] ?? ICONS.service).map((d) => s('path', { d }));
export const iconSvg = (name) => s('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, iconPaths(name));
export const iconButton = (name, label, onclick, extra) => h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick, ...extra }, iconSvg(name));

export const svgLines = (lines, { x, y, step, ...props }) =>
  s('text', { x, y, ...props }, lines.map((line, i) => s('tspan', { x, dy: i ? step : 0 }, line)));

export const STATUS_ICONS = { success: 'ui-check', warning: 'alert', danger: 'ui-close', info: 'ui-info', inactive: 'ui-minus', neutral: 'concept' };
export const statusMark = (status) => (status ? h('span', { class: 'status-mark', 'data-status': status, role: 'img', 'aria-label': status }, iconSvg(STATUS_ICONS[status])) : null);

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** Calls back with the width now and whenever it changes. */
export function observeWidth(element, callback) {
  let last = 0;
  new ResizeObserver(([entry]) => {
    const width = Math.floor(entry.contentRect.width);
    if (width && width !== last) {
      last = width;
      callback(width);
    }
  }).observe(element);
}

/** Scrolls a container, never the page, just enough to show a child range. */
export function reveal(container, top, bottom) {
  const margin = 32;
  const view = container.clientHeight;
  let target = container.scrollTop;
  if (bottom + margin > target + view) target = bottom + margin - view;
  if (top - margin < target) target = top - margin;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  container.scrollTo({ top: Math.max(0, target), behavior: reduced ? 'auto' : 'smooth' });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = h('textarea', { class: 'offscreen' });
    area.value = text;
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}

/* A single tooltip element, shared by all charts. */
let tooltipElement;
export function showTooltip(content, clientX, clientY) {
  tooltipElement ??= document.body.appendChild(h('div', { class: 'tooltip', role: 'status' }));
  tooltipElement.replaceChildren(...[content].flat());
  tooltipElement.hidden = false;
  const { width, height } = tooltipElement.getBoundingClientRect();
  const left = clientX + 16 + width > innerWidth ? clientX - width - 16 : clientX + 16;
  tooltipElement.style.transform = `translate(${Math.round(Math.max(8, left))}px, ${Math.round(clamp(clientY - height / 2, 8, innerHeight - height - 8))}px)`;
}
export function hideTooltip() {
  if (tooltipElement) tooltipElement.hidden = true;
}
