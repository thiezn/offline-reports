import { formatValue } from '../shared/format.mjs';
import { clamp, h, iconSvg, statusMark } from './dom.mjs';

export function createTree(model) {
  const view = { el: null, onSelect: null, naturalWidth: 420 + model.metrics.length * 110 };
  const nodes = new Map();
  const expanded = new Set();
  (function index(list, parent, level) {
    const peak = Object.fromEntries(model.metrics.map(({ field }) => [field, Math.max(0, ...list.map((node) => node.metrics[field] ?? 0))]));
    list.forEach((node, position) => {
      nodes.set(node.id, { ...node, parent, level, peak, position, siblings: list.length, childIds: node.children?.map((child) => child.id) ?? [] });
      if (node.children && level < model.expand) expanded.add(node.id);
      if (node.children) index(node.children, node.id, level + 1);
    });
  })(model.nodes, null, 0);
  const roots = model.nodes.map((node) => node.id);
  const folders = [...nodes.values()].filter((node) => node.children).map((node) => node.id);

  let query = '';
  let current = roots[0];
  let selected = null;
  let focused = new Set();
  const input = h('input', {
    type: 'search', placeholder: 'Filter', 'aria-label': 'Filter the tree', autocomplete: 'off', spellcheck: 'false',
    oninput: () => {
      query = input.value;
      render();
    },
  });
  const list = h('div', { class: 'tree-rows', role: 'tree', 'aria-label': model.title ?? 'Tree', onkeydown: onKey });
  view.el = h('div', { class: 'tree', style: `--metrics:${model.metrics.length}` },
    h('div', { class: 'table-tools' }, h('label', { class: 'search' }, iconSvg('ui-search'), input), h('span', { class: 'spacer' }),
      h('button', { type: 'button', class: 'button', onclick: () => setAll(true) }, 'Expand all'), h('button', { type: 'button', class: 'button', onclick: () => setAll(false) }, 'Collapse all')),
    h('div', { class: 'tree-scroll' },
      model.metrics.length > 0 && h('div', { class: 'tree-row tree-head', 'aria-hidden': 'true' }, h('span', { class: 'tree-name' }, 'Name'), model.metrics.map((metric) => h('span', { class: 'tree-metric' }, metric.label))), list));

  function setAll(open) {
    expanded.clear();
    if (open) folders.forEach((id) => expanded.add(id));
    render();
  }

  /** Ids to show, in order. While filtering, matches bring along their ancestors. */
  function visibleIds() {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    const keep = terms.length ? new Set() : null;
    if (keep) {
      for (const node of nodes.values()) {
        const text = `${node.id} ${node.name} ${node.tag ?? ''}`.toLowerCase();
        if (terms.every((term) => text.includes(term))) for (let id = node.id; id !== null && !keep.has(id); id = nodes.get(id).parent) keep.add(id);
      }
    }
    const out = [];
    (function walk(ids) {
      for (const id of ids) {
        if (keep && !keep.has(id)) continue;
        out.push(id);
        if (keep || expanded.has(id)) walk(nodes.get(id).childIds);
      }
    })(roots);
    return out;
  }

  function render(keepFocus) {
    const ids = visibleIds();
    if (!ids.includes(current)) current = ids[0];
    list.replaceChildren(...(ids.length ? ids.map(renderRow) : [h('p', { class: 'tree-empty' }, `Nothing matches “${query}”.`)]));
    if (keepFocus) list.querySelector('[tabindex="0"]')?.focus();
  }

  function renderRow(id) {
    const node = nodes.get(id);
    const open = query ? true : expanded.has(id);
    const row = h('div', {
      class: ['tree-row', focused.has(id) && 'is-focus', focused.size > 0 && !focused.has(id) && 'is-dim', selected === id && 'is-selected'].filter(Boolean).join(' '), 'data-id': id, role: 'treeitem',
      'aria-level': node.level + 1, 'aria-posinset': node.position + 1, 'aria-setsize': node.siblings, 'aria-expanded': node.children ? open : undefined, tabindex: id === current ? 0 : -1,
      onclick: () => {
        current = id;
        activate(id, true);
      },
    },
    h('span', { class: 'tree-name' }, h('span', { class: 'tree-indent' }), node.children ? h('span', { class: 'tree-toggle' }, iconSvg('ui-chevron')) : h('span', { class: 'tree-toggle' }),
      iconSvg(node.icon), h('span', { class: 'tree-label' }, node.name), node.tag && h('span', { class: 'tag' }, node.tag), statusMark(node.status)),
    model.metrics.map((metric) => {
      const value = node.metrics[metric.field];
      const bar = metric.bar && value !== undefined && h('span', { class: 'cell-bar' }, h('span'));
      if (bar) bar.firstChild.style.width = `${node.peak[metric.field] ? clamp((value / node.peak[metric.field]) * 100, 0, 100) : 0}%`;
      return h('span', { class: 'tree-metric' }, h('span', {}, value === undefined ? '' : formatValue(value, metric.format)), bar);
    }));
    row.style.setProperty('--level', node.level);
    return row;
  }

  function activate(id, keepFocus) {
    const node = nodes.get(id);
    if (node.children && !query) {
      if (!expanded.delete(id)) expanded.add(id);
    }
    if (view.details(id)) view.onSelect?.(id);
    render(keepFocus);
  }

  function onKey(event) {
    const ids = visibleIds();
    const at = ids.indexOf(current);
    const node = nodes.get(current);
    if (!node) return;
    const moves = { ArrowDown: ids[at + 1], ArrowUp: ids[at - 1], Home: ids[0], End: ids.at(-1) };
    if (event.key in moves) current = moves[event.key] ?? current;
    else if (event.key === 'ArrowRight') {
      if (node.children && !expanded.has(current) && !query) expanded.add(current);
      else if (node.children) current = node.childIds[0] ?? current;
    } else if (event.key === 'ArrowLeft') {
      if (node.children && expanded.has(current) && !query) expanded.delete(current);
      else current = node.parent ?? current;
    } else if (event.key === 'Enter' || event.key === ' ') activate(current);
    else return;
    event.preventDefault();
    event.stopPropagation();
    render(true);
  }

  view.details = (id) => {
    const node = nodes.get(id);
    return node && (node.html || node.payloads?.length) ? { title: node.name, meta: node.id === node.name ? '' : node.id, icon: node.icon, html: node.html, payloads: node.payloads ?? [], links: [] } : null;
  };
  view.select = (id) => {
    selected = id;
    render();
  };
  view.focus = (ids) => {
    focused = new Set(ids ?? []);
    for (const id of focused) for (let parent = nodes.get(id).parent; parent !== null; parent = nodes.get(parent).parent) expanded.add(parent);
    if (focused.size) query = input.value = '';
    render();
  };
  render();
  return view;
}
