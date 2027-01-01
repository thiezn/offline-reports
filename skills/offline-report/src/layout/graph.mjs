import { forceLayout, straightRoutes } from './force.mjs';
import { layeredLayout } from './layered.mjs';
import { routeEdges } from './router.mjs';
import { textWidth, widestLine, wrapText } from './text.mjs';

const MARGIN = 24;
const LABEL_SIZE = 11.5;
const ICON_COLUMN = 46;
const EDGE_LABEL_WIDTH = 138;

/**
 * Wraps the texts that playthrough steps swap in, and returns every text a node
 * or edge will ever show, so that boxes are sized for all of their states.
 */
function resolveVariants(spec, walkthroughs) {
  const initial = new Map([...spec.nodes, ...spec.edges].map((item) => [item.id, item]));
  const texts = new Map([...initial].map(([id, item]) => [id, [item]]));
  const edgeIds = new Set(spec.edges.map((edge) => edge.id));
  for (const sets of walkthroughs) {
    // Changes accumulate within one walkthrough; the next one starts afresh.
    const current = new Map(initial);
    for (const set of sets) {
      for (const [id, change] of Object.entries(set ?? {})) {
        if (!initial.has(id) || (change.label === undefined && change.sublabel === undefined)) continue;
        const state = { ...current.get(id), ...change };
        current.set(id, state);
        texts.get(id).push(state);
        if (edgeIds.has(id)) change.lines = wrapText(state.label ?? '', LABEL_SIZE, EDGE_LABEL_WIDTH, 2);
        else {
          const { lines, subLines } = measureNode(state);
          Object.assign(change, { lines, subLines });
        }
      }
    }
  }
  return texts;
}

/**
 * Turns a validated graph spec into drawable geometry. `walkthroughs` holds the
 * "set" objects, step by step, of every playthrough that changes this graph.
 */
export function layoutGraph(spec, walkthroughs = [(spec.steps ?? []).map((step) => step.set)]) {
  const { type } = spec.layout;
  let direction = spec.layout.direction === 'auto' ? 'LR' : spec.layout.direction;
  const variants = resolveVariants(spec, walkthroughs);
  const roomiest = (sizes, key) => Math.max(...sizes.map((size) => size[key]));
  const nodes = spec.nodes.map((node) => {
    const sizes = variants.get(node.id).map(measureNode);
    return { ...sizes[0], w: roomiest(sizes, 'w'), h: roomiest(sizes, 'h'), id: node.id, parent: node.group, rank: node.rank, at: node.at };
  });
  let groups = spec.groups.map((group) => ({
    id: group.id, parent: group.parent, direction: group.direction, columns: group.columns,
    minWidth: textWidth(group.label, 12, { bold: true }) + (group.kind ? 20 : 0) + 32,
  }));
  const edges = spec.edges.map((edge) => {
    const wrapped = variants.get(edge.id).map(({ label }) => (label ? wrapText(label, LABEL_SIZE, EDGE_LABEL_WIDTH, 2) : []));
    const sizes = wrapped.map((lines) => ({ w: lines.length ? Math.ceil(widestLine(lines, LABEL_SIZE)) + 12 : 0, h: lines.length ? lines.length * 14 + 6 : 0 }));
    return { id: edge.id, from: edge.from, to: edge.to, lines: wrapped[0], labelW: roomiest(sizes, 'w'), labelH: roomiest(sizes, 'h') };
  });

  let boxes;
  if (type === 'layered') {
    boxes = layeredLayout({ groups, nodes, edges, direction });
    if (spec.layout.direction === 'auto') {
      // Left to right reads best; give it up only for clearly larger text.
      const rows = groups.map((group) => (group.parent === undefined ? { ...group, direction: group.direction ?? 'LR' } : group));
      for (const arranged of groups.length ? [groups, rows] : [groups]) {
        const alternative = layeredLayout({ groups: arranged, nodes, edges, direction: 'TB' });
        if (legibility(alternative) > legibility(boxes) * 1.1) [boxes, direction, groups] = [alternative, 'TB', arranged];
      }
    }
  }
  else if (type === 'force') boxes = forceLayout({ nodes, edges });
  else boxes = manualLayout({ groups, nodes, edges });
  for (const [id, box] of boxes) boxes.set(id, { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });
  for (const node of nodes) boxes.get(node.id).shape = node.shape;

  const headers = new Map(groups.map((group) => {
    const box = boxes.get(group.id);
    return [group.id, { x: box.x + 8, y: box.y + 4, w: group.minWidth - 16, h: 22 }];
  }));
  const routes = type === 'force'
    ? straightRoutes(edges, boxes)
    : routeEdges({ edges: edges.map((edge) => ({ ...edge, direction: flowBetween(edge, groups, nodes, direction) })), boxes, groupIds: new Set(groups.map((group) => group.id)), headers });
  const titles = new Map(groups.map((group) => [group.id, placeTitle(boxes.get(group.id), headers.get(group.id), [...routes.values()])]));
  const labels = placeLabels(edges, routes, nodes.map((node) => boxes.get(node.id)), [...titles.values()]);

  const bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const include = (x, y) => {
    bounds.x1 = Math.min(bounds.x1, x);
    bounds.y1 = Math.min(bounds.y1, y);
    bounds.x2 = Math.max(bounds.x2, x);
    bounds.y2 = Math.max(bounds.y2, y);
  };
  for (const box of [...boxes.values(), ...labels.values()]) {
    include(box.x, box.y);
    include(box.x + box.w, box.y + box.h);
  }
  for (const points of routes.values()) points.forEach(([x, y]) => include(x, y));
  const dx = MARGIN - bounds.x1;
  const dy = MARGIN - bounds.y1;
  const round = (value) => Math.round(value * 10) / 10;
  const shifted = (box) => ({ x: round(box.x + dx), y: round(box.y + dy), w: round(box.w), h: round(box.h) });

  return {
    width: Math.ceil(bounds.x2 - bounds.x1 + 2 * MARGIN),
    height: Math.ceil(bounds.y2 - bounds.y1 + 2 * MARGIN),
    groups: Object.fromEntries(groups.map((group) => [group.id, { ...shifted(boxes.get(group.id)), titleX: round(titles.get(group.id).x - boxes.get(group.id).x) }])),
    nodes: Object.fromEntries(nodes.map((node) => [node.id, { ...shifted(boxes.get(node.id)), shape: node.shape, lines: node.lines, subLines: node.subLines }])),
    edges: Object.fromEntries(edges.map((edge) => [edge.id, {
      points: routes.get(edge.id).map(([x, y]) => [round(x + dx), round(y + dy)]),
      ...(labels.has(edge.id) ? { label: { ...shifted(labels.get(edge.id)), lines: edge.lines } } : {}),
    }])),
  };
}

/** The scale at which a layout fits the reading area, beside or above the inspector. */
function legibility(boxes) {
  const all = [...boxes.values()];
  const width = Math.max(...all.map((box) => box.x + box.w)) + 2 * MARGIN;
  const height = Math.max(...all.map((box) => box.y + box.h)) + 2 * MARGIN;
  return Math.min(1, Math.max(Math.min(660 / width, 600 / height), Math.min(1060 / width, 480 / height)));
}

/** Layout direction of the innermost group that contains both ends of an edge. */
function flowBetween(edge, groups, nodes, direction) {
  const byId = new Map([...groups, ...nodes].map((item) => [item.id, item]));
  const enclosing = (id) => {
    const chain = [];
    for (let parent = byId.get(id).parent; parent !== undefined; parent = byId.get(parent).parent) chain.push(parent);
    return chain;
  };
  const shared = enclosing(edge.from).filter((id) => enclosing(edge.to).includes(id));
  return shared.map((id) => byId.get(id).direction).find(Boolean) ?? direction;
}

function measureNode({ label, sublabel, kind }) {
  const shape = kind === 'decision' ? 'diamond' : kind === 'start' || kind === 'end' ? 'pill' : 'card';
  const bold = { bold: true };
  if (shape === 'diamond') {
    const lines = wrapText(label, 12.5, 112, 3, bold);
    const textW = widestLine(lines, 12.5, bold);
    const textH = lines.length * 16;
    return { shape, lines, subLines: [], w: Math.ceil(Math.max(110, textW * 1.45 + 34)), h: Math.ceil(Math.max(70, textH * 1.9 + 26)) };
  }
  const lines = wrapText(label, 13, 172, 2, bold);
  const subLines = sublabel ? wrapText(sublabel, LABEL_SIZE, 178, 2) : [];
  const text = Math.max(widestLine(lines, 13, bold), widestLine(subLines, LABEL_SIZE));
  const height = lines.length * 17 + subLines.length * 15 + 20;
  if (shape === 'pill') return { shape, lines, subLines, w: Math.ceil(text + 58), h: Math.max(40, height) };
  return { shape, lines, subLines, w: Math.ceil(Math.max(112, text + ICON_COLUMN + 16)), h: Math.max(48, height) };
}

/** Grid coordinates to pixels; fractional positions interpolate between neighbouring tracks. */
function manualLayout({ groups, nodes, edges }) {
  const labelled = edges.some((edge) => edge.lines.length);
  const tracks = (axis, size, gap) => {
    const last = Math.ceil(Math.max(0, ...nodes.map((node) => node.at[axis])));
    const extent = Array(last + 1).fill(0);
    for (const node of nodes) extent[Math.round(node.at[axis])] = Math.max(extent[Math.round(node.at[axis])], node[size]);
    const typical = Math.max(...extent);
    const centres = [];
    extent.forEach((value, i) => centres.push(i ? centres[i - 1] + ((extent[i - 1] || typical) + (value || typical)) / 2 + gap : 0));
    return (value) => {
      const low = Math.floor(value);
      const next = centres[low + 1] ?? centres[low];
      return centres[low] + (next - centres[low]) * (value - low);
    };
  };
  const x = tracks(0, 'w', labelled ? 110 : 76);
  const y = tracks(1, 'h', groups.length ? 84 : 58);
  const boxes = new Map(nodes.map((node) => [node.id, { x: x(node.at[0]) - node.w / 2, y: y(node.at[1]) - node.h / 2, w: node.w, h: node.h }]));
  const bound = (group) => {
    if (boxes.has(group.id)) return;
    const children = [...groups.filter((other) => other.parent === group.id), ...nodes.filter((node) => node.parent === group.id)];
    children.filter((child) => !child.shape).forEach(bound);
    const inner = children.map((child) => boxes.get(child.id));
    const left = Math.min(...inner.map((box) => box.x)) - 18;
    const top = Math.min(...inner.map((box) => box.y)) - 32;
    const right = Math.max(...inner.map((box) => box.x + box.w)) + 18;
    const bottom = Math.max(...inner.map((box) => box.y + box.h)) + 18;
    boxes.set(group.id, { x: left, y: top, w: Math.max(group.minWidth, right - left), h: bottom - top });
  };
  groups.forEach(bound);
  return boxes;
}

const intersection = (a, b, pad = 0) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + pad;
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + pad;
  return w > 0 && h > 0 ? w * h : 0;
};

/** Moves a group title along its header when an edge enters the group right through the text. */
function placeTitle(box, header, routes) {
  let best = null;
  const free = box.w - header.w - 16;
  for (const share of free > 0 ? [0, 1, 0.5, 0.25, 0.75] : [0]) {
    const spot = { ...header, x: header.x + free * share };
    let hits = 0;
    for (const route of routes) for (let i = 0; i + 1 < route.length; i++) if (crossing(route[i], route[i + 1], spot)) hits++;
    if (!best || hits < best.hits) best = { hits, spot };
  }
  return best.spot;
}

/** Tries several spots along every route and keeps the one with the least overlap. */
function placeLabels(edges, routes, nodeBoxes, headerBoxes) {
  const placed = new Map();
  for (const edge of edges) {
    if (!edge.lines.length) continue;
    const points = routes.get(edge.id);
    const segments = points.slice(1).map((point, i) => ({ a: points[i], b: point, length: Math.hypot(point[0] - points[i][0], point[1] - points[i][1]) }));
    const total = segments.reduce((sum, segment) => sum + segment.length, 0);
    let best = null;
    let travelled = 0;
    for (const { a, b, length } of segments) {
      for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const box = { x: a[0] + (b[0] - a[0]) * t - edge.labelW / 2, y: a[1] + (b[1] - a[1]) * t - edge.labelH / 2, w: edge.labelW, h: edge.labelH };
        const along = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? edge.labelW : edge.labelH;
        let score = Math.abs((travelled + length * t) / total - 0.5) * 30 + Math.max(0, along + 20 - length) * 1.5;
        for (const other of nodeBoxes) score += intersection(box, other, 4) * 4;
        for (const other of headerBoxes) score += intersection(box, other) * 2;
        for (const other of placed.values()) score += intersection(box, other, 4) * 4;
        for (const [id, route] of routes) {
          if (id === edge.id) continue;
          for (let i = 0; i + 1 < route.length; i++) score += crossing(route[i], route[i + 1], box) * 1.2;
        }
        if (!best || score < best.score - 1e-6) best = { score, box };
      }
      travelled += length;
    }
    placed.set(edge.id, best.box);
  }
  return placed;
}

/** Length of an axis-aligned segment's overlap with a box; slanted segments use sampling. */
function crossing([x1, y1], [x2, y2], box) {
  const samples = 16;
  let inside = 0;
  for (let i = 0; i <= samples; i++) {
    const x = x1 + ((x2 - x1) * i) / samples;
    const y = y1 + ((y2 - y1) * i) / samples;
    if (x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h) inside++;
  }
  if (inside) return Math.max(18, (inside / samples) * Math.hypot(x2 - x1, y2 - y1));
  const clear = Math.max(x1, x2) < box.x || Math.min(x1, x2) > box.x + box.w || Math.max(y1, y2) < box.y || Math.min(y1, y2) > box.y + box.h;
  return clear || (x1 !== x2 && y1 !== y2) ? 0 : 18;
}
