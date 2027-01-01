import { h, iconPaths, observeWidth, reveal, s, STATUS_ICONS, svgLines } from './dom.mjs';

export function createSequence(model) {
  const view = { el: null, onSelect: null, naturalWidth: model.width };
  const { width, height, headerHeight } = model;
  const actorById = new Map(model.actors.map((actor) => [actor.id, actor]));

  // Participants live in their own SVG, so they can stay in view while the messages scroll.
  const header = s('svg', { class: 'sequence-head', viewBox: `0 0 ${width} ${headerHeight}`, 'aria-hidden': 'true' }, model.actors.map((actor) => {
    const top = (headerHeight - actor.h) / 2;
    return s('g', { class: 'actor', 'data-actor': actor.id, 'data-status': actor.status ?? 'neutral', transform: `translate(${actor.x - actor.w / 2} ${top})` },
      s('rect', { class: 'actor-box', width: actor.w, height: actor.h, rx: 9 }),
      s('g', { class: 'actor-icon', transform: `translate(12 ${actor.h / 2 - 9}) scale(0.75)` }, iconPaths(actor.icon)),
      svgLines(actor.lines, { class: 'actor-label', x: 40, y: 23, step: 17 }),
      actor.subLines.length > 0 && svgLines(actor.subLines, { class: 'actor-sublabel', x: 40, y: 23 + actor.lines.length * 17 - 1, step: 15 }));
  }));

  const body = s('svg', { class: 'sequence-body', viewBox: `0 0 ${width} ${height}`, role: 'list', 'aria-label': 'Messages' });
  for (const actor of model.actors) body.append(s('line', { class: 'lifeline', 'data-actor': actor.id, x1: actor.x, x2: actor.x, y1: 0, y2: height }));
  for (const fragment of model.fragments) {
    body.append(s('g', { class: 'fragment' },
      s('rect', { x: fragment.x, y: fragment.y, width: fragment.w, height: fragment.h, rx: 8 }),
      s('path', { class: 'fragment-tab', d: `M${fragment.x} ${fragment.y + 22}h${fragment.kindW - 8}l8 -8v-14H${fragment.x + 8}a8 8 0 0 0 -8 8z` }),
      s('text', { class: 'fragment-kind', x: fragment.x + 9, y: fragment.y + 15 }, fragment.kind),
      s('text', { class: 'fragment-label', x: fragment.x + fragment.kindW + 10, y: fragment.y + 15 }, `[${fragment.label}]`),
      fragment.branches.map((branch) => [
        s('line', { class: 'fragment-branch', x1: fragment.x, x2: fragment.x + fragment.w, y1: branch.y, y2: branch.y }),
        s('text', { class: 'fragment-label', x: fragment.x + 12, y: branch.y + 17 }, branch.label),
      ])));
  }
  for (const bar of model.activations) body.append(s('rect', { class: 'activation', 'data-actor': bar.actor, x: bar.x, y: bar.y, width: 10, height: bar.h, rx: 3 }));

  const rows = new Map();
  for (const row of model.rows) body.append(renderRow(row));

  function renderRow(row) {
    const props = { class: `row row-${row.type}`, 'data-id': row.id, 'data-status': row.status ?? 'neutral' };
    if (row.type === 'divider') {
      const centre = row.x + row.w / 2;
      return s('g', props, s('line', { x1: row.x, x2: row.x + row.w, y1: row.y, y2: row.y }),
        s('rect', { x: centre - row.labelW / 2, y: row.y - 10, width: row.labelW, height: 20, rx: 10 }), s('text', { x: centre, y: row.y + 4 }, row.label));
    }
    let el;
    if (row.type === 'note') {
      el = s('g', props, s('rect', { x: row.x, y: row.y, width: row.w, height: row.h, rx: 6 }), svgLines(row.lines, { x: row.x + 12, y: row.y + 20, step: 16 }));
      rows.set(row.id, { el, top: row.y, bottom: row.y + row.h, actors: [] });
    } else if (row.type === 'state') {
      el = s('g', props, s('rect', { x: row.x, y: row.y, width: row.w, height: row.h, rx: 13 }), s('circle', { cx: row.x + 13, cy: row.y + 13, r: 3.5 }), svgLines(row.lines, { x: row.x + 22, y: row.y + 17, step: 15 }));
      rows.set(row.id, { el, top: row.y, bottom: row.y + row.h, actors: [] });
    } else el = renderMessage(row, props);
    return el;
  }

  function renderMessage(row, props) {
    const direction = row.x2 >= row.x1 ? 1 : -1;
    const tipY = row.self ? row.y + row.h : row.y;
    const heading = row.self ? -1 : direction;
    const line = row.self
      ? `M${row.x1} ${row.y}h16a8 8 0 0 1 8 8v${row.h - 16}a8 8 0 0 1 -8 8H${row.x2 + 6}`
      : `M${row.x1} ${row.y}H${row.x2 - direction * (row.style === 'async' ? 1 : 6)}`;
    const head = row.style === 'sync'
      ? `M${row.x2} ${tipY}l${-9 * heading} -4.500v9z`
      : `M${row.x2 - 8 * heading} ${tipY - 5}L${row.x2} ${tipY}L${row.x2 - 8 * heading} ${tipY + 5}`;
    const textX = row.labelX + (row.number ? 24 : 0);
    const textY = row.self ? row.labelY - (row.lines.length - 1) * 8 + 4 : row.labelY + 4;
    const activate = () => view.onSelect?.(row.id);
    const from = actorById.get(row.from).label;
    const to = actorById.get(row.to).label;
    const mark = STATUS_ICONS[row.status];
    const el = s('g', {
      ...props, 'data-style': row.style, tabindex: 0, role: 'button', 'aria-label': `${row.number ? `${row.number}. ` : ''}${from} to ${to}: ${row.lines.join(' ')}`,
      onclick: activate, onkeydown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        activate();
      },
    },
    s('rect', { class: 'row-hit', x: 8, y: row.self ? row.y - 8 : row.y - row.h - 5, width: width - 16, height: row.h + (row.self ? 16 : 14), rx: 8 }),
    row.time && s('text', { class: 'row-time', x: model.timeX + 4, y: row.y + 4 }, row.time),
    s('path', { class: 'message-line', d: line }), s('path', { class: 'message-head', d: head }),
    row.number && s('g', { class: 'message-number', transform: `translate(${row.labelX + 9} ${textY - 4.5})` }, s('rect', { x: -10, y: -8.5, width: 20, height: 17, rx: 8.5 }), s('text', { y: 3.7 }, row.number)),
    svgLines(row.lines, { class: 'message-label', x: textX, y: textY, step: 16 }),
    row.status && mark && s('title', {}, row.status));
    rows.set(row.id, { el, top: row.self ? row.y - 8 : row.y - row.h - 5, bottom: row.y + 10 + (row.self ? row.h : 0), actors: [row.from, row.to] });
    return el;
  }

  const scroller = h('div', { class: 'sequence-scroll' }, h('div', { class: 'sequence-sticky' }, header), body);
  view.el = h('div', { class: 'sequence' }, scroller);
  let scale = 1;
  const resize = (available) => {
    const expanded = view.el.closest('.is-expanded');
    scale = Math.min(expanded ? 1.5 : 1.12, Math.max(0.74, available / width));
    for (const svg of [header, body]) svg.style.width = `${width * scale}px`;
    header.style.height = `${headerHeight * scale}px`;
    body.style.height = `${height * scale}px`;
  };
  observeWidth(view.el, resize);
  view.resize = () => resize(view.el.clientWidth);

  view.focus = (ids, past) => {
    const focused = ids?.length ? new Set(ids) : null;
    const before = new Set(past ?? []);
    const actors = new Set([...(focused ?? [])].flatMap((id) => rows.get(id)?.actors ?? [id]));
    view.el.classList.toggle('is-playing', !!focused);
    for (const [id, { el }] of rows) {
      el.classList.toggle('is-focus', !!focused?.has(id));
      el.classList.toggle('is-past', !!focused && !focused.has(id) && before.has(id));
    }
    for (const el of view.el.querySelectorAll('[data-actor]')) el.classList.toggle('is-focus', actors.has(el.dataset.actor));
    const shown = [...(focused ?? [])].map((id) => rows.get(id)).filter(Boolean);
    if (shown.length) {
      const offset = headerHeight * scale;
      const top = Math.min(...shown.map((row) => row.top)) * scale;
      const bottom = Math.max(...shown.map((row) => row.bottom)) * scale;
      // The sticky header covers the first `offset` pixels of the viewport.
      reveal(scroller, top, bottom + offset);
    } else if (!focused) scroller.scrollTop = 0;
  };
  return view;
}
