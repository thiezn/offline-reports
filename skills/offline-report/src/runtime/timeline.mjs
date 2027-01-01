import { h, reveal, s, statusMark } from './dom.mjs';

export function createTimeline(model) {
  const view = { el: null, onSelect: null, naturalWidth: 440 };
  const items = new Map();
  let phase;
  let date;
  const children = [];
  for (const event of model.events) {
    if (event.phase !== phase) {
      phase = event.phase;
      if (phase) children.push(h('li', { class: 'timeline-phase' }, h('span', {}, phase)));
    }
    const item = h('li', { class: 'timeline-event', 'data-status': event.status ?? 'neutral' }, h('button', { type: 'button', onclick: () => view.onSelect?.(event.id) },
      h('span', { class: 'timeline-time' }, event.date !== date && h('span', { class: 'timeline-date' }, event.date), h('time', {}, event.clock), event.gap && h('small', {}, event.gap)),
      h('span', { class: 'timeline-dot' }, statusMark(event.status)),
      h('span', { class: 'timeline-text' }, h('strong', {}, event.title), event.tag && h('span', { class: 'tag' }, event.tag))));
    date = event.date;
    items.set(event.id, item);
    children.push(item);
  }
  view.el = h('div', { class: 'timeline' }, h('ol', {}, children));
  view.focus = (ids, past) => {
    const focused = ids?.length ? new Set(ids) : null;
    const before = new Set(past ?? []);
    view.el.classList.toggle('is-playing', !!focused);
    for (const [id, item] of items) {
      item.classList.toggle('is-focus', !!focused?.has(id));
      item.classList.toggle('is-past', !!focused && !focused.has(id) && before.has(id));
    }
    const shown = [...(focused ?? [])].map((id) => items.get(id));
    if (shown.length) reveal(view.el, Math.min(...shown.map((item) => item.offsetTop)), Math.max(...shown.map((item) => item.offsetTop + item.offsetHeight)));
  };
  return view;
}

function sparkline(values) {
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values.map((value, i) => [(i / (values.length - 1)) * 86 + 3, 23 - ((value - low) / span) * 20]);
  return s('svg', { class: 'sparkline', viewBox: '0 0 92 26', role: 'img', 'aria-label': `Trend: ${values.join(', ')}` }, s('path', { d: `M${points.map((point) => point.join(' ')).join('L')}` }), s('circle', { cx: points.at(-1)[0], cy: points.at(-1)[1], r: 3 }));
}

export function createStats(model) {
  const cards = model.items.map((item) => h('div', { class: 'stat', 'data-id': item.id, 'data-status': item.status },
    h('span', { class: 'stat-label' }, item.label), h('span', { class: 'stat-value' }, h('span', {}, item.value), statusMark(item.status)),
    (item.note || item.delta) && h('span', { class: 'stat-note' }, item.delta && h('strong', {}, item.delta), item.delta && item.note && ' ', item.note), item.trend && sparkline(item.trend)));
  const el = h('div', { class: 'stats' }, cards);
  return {
    el, naturalWidth: 420,
    focus(ids) {
      el.classList.toggle('is-playing', !!ids?.length);
      cards.forEach((card) => card.classList.toggle('is-focus', !!ids?.includes(card.dataset.id)));
    },
  };
}
