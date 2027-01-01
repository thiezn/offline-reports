import { clamp, h, iconButton, iconPaths, observeWidth, s, STATUS_ICONS, svgLines } from './dom.mjs';

const MAX_HEIGHT = 640;

/** Orthogonal polyline with rounded corners. */
function roundedPath(points, radius = 9) {
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [[x0, y0], [x, y], [x1, y1]] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(x - x0, y - y0);
    const after = Math.hypot(x1 - x, y1 - y);
    const r = Math.min(radius, before / 2, after / 2);
    d += ` L${x - ((x - x0) / before) * r} ${y - ((y - y0) / before) * r} Q${x} ${y} ${x + ((x1 - x) / after) * r} ${y + ((y1 - y) / after) * r}`;
  }
  const [x, y] = points.at(-1);
  return `${d} L${x} ${y}`;
}

function arrowHead([x0, y0], [x, y]) {
  const angle = Math.atan2(y - y0, x - x0);
  const at = (distance, side) => `${x - distance * Math.cos(angle) + side * Math.sin(angle)} ${y - distance * Math.sin(angle) - side * Math.cos(angle)}`;
  return `M${x} ${y} L${at(9, 4.5)} L${at(9, -4.5)} Z`;
}

/** Shortens the line so that it ends under the arrowhead rather than at its tip. */
function trimmed(points, atStart, atEnd) {
  const cut = ([x0, y0], [x, y]) => {
    const length = Math.hypot(x - x0, y - y0) || 1;
    const by = Math.min(6, length / 2);
    return [x - ((x - x0) / length) * by, y - ((y - y0) / length) * by];
  };
  const out = points.map((point) => [...point]);
  if (atEnd) out[out.length - 1] = cut(points.at(-2), points.at(-1));
  if (atStart) out[0] = cut(points[1], points[0]);
  return out;
}

export function createGraph(model) {
  const items = new Map();
  const view = { el: null, onSelect: null, naturalWidth: model.width };
  const viewport = s('g', { class: 'viewport' });
  const svg = s('svg', { class: 'graph-svg', role: 'group', 'aria-label': 'Diagram' }, viewport);

  const select = (id) => (event) => {
    if (moved) return;
    event.stopPropagation();
    view.onSelect?.(id);
  };
  const interactive = (id, label) => ({
    'data-id': id, tabindex: 0, role: 'button', 'aria-label': label, onclick: select(id),
    onkeydown: (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      view.onSelect?.(id);
    },
  });
  const register = (spec, type, el, paint) => {
    items.set(spec.id, { spec, type, el, paint });
    paint(spec);
    return el;
  };

  const depth = (group) => (group.parent ? 1 + depth(model.groups.find((other) => other.id === group.parent)) : 0);
  for (const group of [...model.groups].sort((a, b) => depth(a) - depth(b))) {
    viewport.append(register(group, 'group', s('g', { class: 'group', ...interactive(group.id, `${group.label}, group`) },
      s('rect', { x: group.x, y: group.y, width: group.w, height: group.h, rx: 12 })), function paint({ status }) {
      items.get(group.id).el.dataset.status = status ?? 'neutral';
    }));
  }

  // Titles and labels are drawn last, so that lines never run through the text.
  const labels = s('g', {}, model.groups.map((group) => s('g', { class: 'group-title', 'data-status': group.status ?? 'neutral' },
    group.icon && s('g', { class: 'group-icon', transform: `translate(${group.x + group.titleX + 4} ${group.y + 9}) scale(0.62)` }, iconPaths(group.icon)),
    s('text', { x: group.x + group.titleX + (group.icon ? 24 : 6), y: group.y + 21 }, group.label))));
  for (const edge of model.edges) {
    const both = edge.arrow === 'both';
    const line = roundedPath(trimmed(edge.points, both, edge.arrow !== 'none'), 9);
    const from = items.get(edge.from)?.spec ?? model.nodes.find((node) => node.id === edge.from);
    const to = items.get(edge.to)?.spec ?? model.nodes.find((node) => node.id === edge.to);
    const label = edge.label && s('g', { class: 'edge-label', 'data-id': edge.id, onclick: select(edge.id) });
    if (label) labels.append(label);
    viewport.append(register(edge, 'edge', s('g', { class: 'edge', 'data-style': edge.style, ...interactive(edge.id, `${from.label} to ${to.label}${edge.text ? `: ${edge.text}` : ''}`) },
      s('path', { class: 'edge-hit', d: line }),
      s('path', { class: 'edge-line', d: line }),
      s('path', { class: 'edge-flow', d: line }),
      edge.arrow !== 'none' && s('path', { class: 'edge-arrow', d: arrowHead(edge.points.at(-2), edge.points.at(-1)) }),
      both && s('path', { class: 'edge-arrow', d: arrowHead(edge.points[1], edge.points[0]) })), function paint({ status, lines = edge.label?.lines, hidden }) {
      const { el } = items.get(edge.id);
      el.dataset.status = status ?? 'neutral';
      el.classList.toggle('is-hidden', !!hidden);
      if (!label) return;
      label.dataset.status = status ?? 'neutral';
      label.classList.toggle('is-hidden', !!hidden);
      const { x, y, w, h: height } = edge.label;
      label.replaceChildren(s('rect', { x, y, width: w, height, rx: 6 }), svgLines(lines, { x: x + w / 2, y: y + height / 2 - (lines.length - 1) * 7 + 4, step: 14 }));
    }));
  }

  for (const node of model.nodes) {
    const shape = node.shape === 'diamond'
      ? s('path', { class: 'node-box', d: `M${node.w / 2} 0 L${node.w} ${node.h / 2} L${node.w / 2} ${node.h} L0 ${node.h / 2} Z` })
      : s('rect', { class: 'node-box', width: node.w, height: node.h, rx: node.shape === 'pill' ? node.h / 2 : 9 });
    const content = s('g');
    const name = [node.label, node.sublabel, node.status].filter(Boolean).join(', ');
    viewport.append(register(node, 'node', s('g', { class: 'node', 'data-shape': node.shape, transform: `translate(${node.x} ${node.y})`, ...interactive(node.id, name) }, shape, content),
      function paint({ status, lines, subLines, badge, hidden }) {
        const { el } = items.get(node.id);
        el.dataset.status = status ?? 'neutral';
        el.classList.toggle('is-hidden', !!hidden);
        const centred = node.shape === 'diamond';
        const textHeight = lines.length * 17 + subLines.length * 15;
        const top = (node.h - textHeight) / 2;
        const x = centred ? node.w / 2 : node.shape === 'pill' ? 38 : 46;
        content.replaceChildren(...[
          !centred && node.shape !== 'pill' && s('rect', { class: 'node-icon-box', x: 9, y: node.h / 2 - 14, width: 28, height: 28, rx: 7 }),
          !centred && s('g', { class: 'node-icon', transform: `translate(${14} ${node.h / 2 - 9}) scale(0.75)` }, iconPaths(node.icon)),
          svgLines(lines, { class: `node-label${centred ? ' is-centred' : ''}`, x, y: top + 13, step: 17 }),
          subLines.length > 0 && svgLines(subLines, { class: 'node-sublabel', x, y: top + lines.length * 17 + 12, step: 15 }),
          status && status !== 'neutral' && s('g', { class: 'node-status', transform: `translate(${node.w - (centred ? node.w / 4 : 4)} ${centred ? node.h / 4 : 3})` },
            s('circle', { r: 9 }), s('g', { transform: 'translate(-6 -6) scale(0.5)' }, iconPaths(STATUS_ICONS[status]))),
          badge && badgeTag(badge, node),
        ].filter(Boolean));
      }));
  }
  viewport.append(labels);

  function badgeTag(text, node) {
    const width = text.length * 6.3 + 14;
    return s('g', { class: 'node-badge', transform: `translate(${Math.max(8, node.w - width - 16)} ${node.h - 8})` }, s('rect', { width, height: 16, rx: 8 }), s('text', { x: width / 2, y: 11.5 }, text));
  }

  /* ---------------------------------------------------------- pan and zoom */

  let size = { w: 0, h: 0 };
  let camera = { x: 0, y: 0, k: 1 };
  let moved = false;
  let focusBounds = null;
  const apply = (animate) => {
    viewport.classList.toggle('is-animated', animate);
    viewport.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.k})`;
  };
  const fitScale = () => Math.min(size.w / model.width, size.h / model.height, el.closest('.is-expanded') ? 1.6 : 1.1);
  const frame = (box, k) => ({ k, x: size.w / 2 - (box.x + box.w / 2) * k, y: size.h / 2 - (box.y + box.h / 2) * k });
  const fit = (animate = true) => {
    const whole = { x: 0, y: 0, w: model.width, h: model.height };
    const k = fitScale();
    // Small focus areas in a large graph would be unreadable at full-graph scale.
    if (focusBounds && k < 0.72) {
      const closer = clamp(Math.min(size.w / (focusBounds.w + 90), size.h / (focusBounds.h + 90)), k, 1);
      camera = frame(closer > k * 1.15 ? focusBounds : whole, closer > k * 1.15 ? closer : k);
    } else camera = frame(whole, k);
    apply(animate);
  };
  const zoom = (factor, cx = size.w / 2, cy = size.h / 2, animate = true) => {
    const k = clamp(camera.k * factor, 0.15, 3);
    camera = { k, x: cx - ((cx - camera.x) * k) / camera.k, y: cy - ((cy - camera.y) * k) / camera.k };
    apply(animate);
  };

  let drag = null;
  svg.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    moved = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, camera: { ...camera } };
  });
  svg.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) svg.setPointerCapture(event.pointerId);
    moved = true;
    svg.classList.add('is-dragging');
    camera = { ...drag.camera, x: drag.camera.x + dx, y: drag.camera.y + dy };
    apply(false);
  });
  const release = () => {
    drag = null;
    svg.classList.remove('is-dragging');
    // The click that ends a drag fires after this and must still be ignored.
    setTimeout(() => (moved = false));
  };
  svg.addEventListener('pointerup', release);
  svg.addEventListener('pointercancel', release);
  svg.addEventListener('click', () => !moved && view.onSelect?.(null));
  svg.addEventListener('wheel', (event) => {
    // Plain scrolling belongs to the page; pinch arrives as ctrl+wheel.
    if (!event.ctrlKey && !event.metaKey && !el.closest('.is-expanded')) return;
    event.preventDefault();
    const box = svg.getBoundingClientRect();
    zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0016)), event.clientX - box.left, event.clientY - box.top, false);
  }, { passive: false });

  const el = h('div', { class: 'graph' }, svg, h('div', { class: 'graph-tools' },
    iconButton('ui-plus', 'Zoom in', () => zoom(1.25)), iconButton('ui-minus', 'Zoom out', () => zoom(0.8)), iconButton('ui-fit', 'Fit to view', () => {
      focusBounds = null;
      fit();
    })));
  view.el = el;
  const resize = (width) => {
    const expanded = el.closest('.is-expanded');
    const natural = Math.min(width / model.width, 1.1) * model.height;
    const height = expanded ? el.clientHeight : clamp(natural, el.closest('.has-steps') ? 340 : 200, MAX_HEIGHT);
    size = { w: width, h: height };
    if (!expanded) svg.style.height = `${height}px`;
    else svg.style.height = '100%';
    fit(false);
  };
  observeWidth(el, resize);
  view.resize = () => resize(el.clientWidth);

  /* --------------------------------------------------------- hover, state */

  const neighbours = new Map([...items.keys()].map((id) => [id, new Set([id])]));
  for (const edge of model.edges) {
    for (const [a, b] of [[edge.from, edge.to], [edge.to, edge.from]]) neighbours.get(a).add(b).add(edge.id);
    neighbours.get(edge.id).add(edge.from).add(edge.to);
  }
  const mark = (name, ids) => {
    for (const element of viewport.querySelectorAll('[data-id]')) element.classList.toggle(name, ids?.has(element.dataset.id) ?? false);
  };
  svg.addEventListener('pointerover', (event) => {
    const id = event.target.closest('.node, .edge, .edge-label')?.dataset.id;
    svg.classList.toggle('is-hovering', !!id);
    mark('is-near', id ? neighbours.get(id) : null);
  });
  svg.addEventListener('pointerleave', () => {
    svg.classList.remove('is-hovering');
    mark('is-near', null);
  });

  view.focus = (ids, past) => {
    const focused = ids?.length ? new Set(ids) : null;
    svg.classList.toggle('is-playing', !!focused);
    mark('is-focus', focused);
    mark('is-past', focused && past ? new Set(past.filter((id) => !focused.has(id))) : null);
    const boxes = [...(focused ?? [])].map((id) => items.get(id)?.spec).filter((spec) => spec?.w);
    focusBounds = null;
    if (boxes.length) {
      const x = Math.min(...boxes.map((box) => box.x));
      const y = Math.min(...boxes.map((box) => box.y));
      focusBounds = { x, y, w: Math.max(...boxes.map((box) => box.x + box.w)) - x, h: Math.max(...boxes.map((box) => box.y + box.h)) - y };
    }
    if (size.w) fit();
  };
  view.select = (id) => mark('is-selected', id ? new Set([id]) : null);
  /** Applies the accumulated state changes of a playthrough; everything else returns to its original state. */
  view.setState = (changes) => {
    for (const [id, item] of items) {
      const change = changes[id] ?? {};
      if (item.type !== 'group') item.paint({ ...item.spec, lines: item.type === 'edge' ? item.spec.label?.lines : item.spec.lines, ...change });
    }
  };
  view.details = (id) => {
    const item = items.get(id);
    if (!item) return null;
    const { spec, type } = item;
    const name = (other) => items.get(other).spec.label;
    return {
      title: type === 'edge' ? spec.text || `${name(spec.from)} → ${name(spec.to)}` : spec.label,
      meta: type === 'edge' ? `${name(spec.from)} ${spec.arrow === 'both' ? '↔' : '→'} ${name(spec.to)}` : spec.sublabel,
      icon: type === 'edge' ? 'ui-link' : spec.icon ?? 'concept',
      html: spec.html, payloads: spec.payloads,
      links: type !== 'node' ? [] : model.edges.filter((edge) => edge.from === id || edge.to === id).map((edge) => ({
        id: edge.id, text: edge.from === id ? `→ ${name(edge.to)}` : `← ${name(edge.from)}`, note: edge.text,
      })),
    };
  };
  return view;
}
