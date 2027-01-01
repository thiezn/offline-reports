import { textWidth, widestLine, wrapText } from './text.mjs';

const MARGIN = 28;
const LABEL = 12.5;
const NOTE = 12;
const ACTIVATION = 10;

/** Turns a validated sequence spec into drawable geometry. Rows never overlap. */
export function layoutSequence(spec) {
  const index = new Map(spec.actors.map((actor, i) => [actor.id, i]));
  const actors = spec.actors.map((actor) => {
    const lines = wrapText(actor.label, 13, 132, 2, { bold: true });
    const subLines = actor.sublabel ? wrapText(actor.sublabel, 11.5, 138, 1) : [];
    const text = Math.max(widestLine(lines, 13, { bold: true }), widestLine(subLines, 11.5));
    return { id: actor.id, lines, subLines, w: Math.ceil(Math.max(104, text + 54)), h: 20 + lines.length * 17 + subLines.length * 15 };
  });
  const headerHeight = Math.max(48, ...actors.map((actor) => actor.h));

  // Column gaps: wide enough for the widest label each pair of neighbours has to carry.
  const gaps = actors.slice(1).map((actor, i) => Math.max(150, (actors[i].w + actor.w) / 2 + 28));
  let rightOverhang = actors.at(-1).w / 2;
  let leftOverhang = actors[0].w / 2;
  let depthMax = 0;
  const flat = [];
  (function walk(items, depth) {
    depthMax = Math.max(depthMax, depth);
    for (const item of items) {
      flat.push(item);
      if (item.type === 'fragment') walk(item.items, depth + 1);
    }
  })(spec.items, 0);
  for (const item of flat) {
    if (item.type === 'message') {
      const [a, b] = [index.get(item.from), index.get(item.to)];
      const wanted = Math.min(textWidth(item.label, LABEL) + (spec.autonumber ? 30 : 8) + 26, 290);
      if (a === b) {
        if (a < gaps.length) gaps[a] = Math.max(gaps[a], Math.min(wanted, 230) + 34);
        else rightOverhang = Math.max(rightOverhang, Math.min(wanted, 230) + 36);
      } else {
        const [low, high] = a < b ? [a, b] : [b, a];
        const spare = gaps.slice(low, high).reduce((x, y) => x + y, 0);
        if (wanted > spare) for (let i = low; i < high; i++) gaps[i] += (wanted - spare) / (high - low);
      }
    } else if (item.type === 'note' || item.type === 'state') {
      const ids = item.type === 'note' ? item.over.map((id) => index.get(id)) : [index.get(item.actor)];
      if (Math.min(...ids) === 0) leftOverhang = Math.max(leftOverhang, 80);
      if (Math.max(...ids) === actors.length - 1) rightOverhang = Math.max(rightOverhang, 80);
    }
  }
  const timed = flat.some((item) => item.time);
  const timeWidth = timed ? Math.ceil(Math.max(...flat.filter((item) => item.time).map((item) => textWidth(item.time, 11, { mono: true })))) + 14 : 0;
  const inset = depthMax * 10;
  let x = MARGIN + timeWidth + inset + leftOverhang;
  actors.forEach((actor, i) => {
    if (i) x += gaps[i - 1];
    actor.x = Math.round(x);
  });
  const width = Math.ceil(x + rightOverhang + inset + MARGIN);
  const left = MARGIN + timeWidth;
  const right = width - MARGIN;

  const rows = [];
  const fragments = [];
  const activations = [];
  const open = new Map(spec.actors.map((actor) => [actor.id, []]));
  let y = 18;
  let number = 0;

  const activationOffset = (id) => Math.max(0, open.get(id).length - 1) * 4;
  const edgeOf = (id, side) => {
    const centre = actors[index.get(id)].x;
    return open.get(id).length ? centre + activationOffset(id) + side * (ACTIVATION / 2) : centre;
  };
  const close = (id, at) => {
    const started = open.get(id).pop();
    if (started) activations.push({ actor: id, x: started.x, y: started.y, h: Math.max(14, at - started.y), item: started.item });
  };

  function place(items, depth) {
    for (const item of items) {
      if (item.type === 'message') message(item);
      else if (item.type === 'note') {
        const ids = item.over.map((id) => index.get(id));
        const [low, high] = [Math.min(...ids), Math.max(...ids)];
        const single = low === high;
        const w = single ? 176 : actors[high].x - actors[low].x + 120;
        const centre = (actors[low].x + actors[high].x) / 2;
        const boxX = Math.max(left - 4, Math.min(centre - w / 2, right - w + 4));
        const lines = wrapText(item.text, NOTE, w - 24, 6);
        const h = lines.length * 16 + 16;
        rows.push({ type: 'note', id: item.id, x: Math.round(boxX), y, w: Math.round(w), h, lines, status: item.status });
        y += h + 16;
      } else if (item.type === 'state') {
        const lines = wrapText(item.label, 12, 170, 1, { bold: true });
        const w = Math.ceil(widestLine(lines, 12, { bold: true })) + 30;
        rows.push({ type: 'state', id: item.id, x: Math.round(actors[index.get(item.actor)].x - w / 2), y, w, h: 26, lines, status: item.status });
        y += 42;
      } else if (item.type === 'divider') {
        rows.push({ type: 'divider', x: left, w: right - left, y: y + 12, label: item.label, labelW: Math.ceil(textWidth(item.label, 11.5, { bold: true })) + 20 });
        y += 40;
      } else if (item.type === 'else') {
        const fragment = fragments.findLast((candidate) => candidate.h === undefined);
        fragment.branches.push({ y, label: `[${item.label}]` });
        y += 30;
      } else {
        const fragment = {
          kind: item.kind, label: item.label, x: left + depth * 10 - 6, y, w: right - left - depth * 20 + 12, branches: [],
          kindW: Math.ceil(textWidth(item.kind, 11, { bold: true })) + 20,
        };
        fragments.push(fragment);
        y += 40;
        place(item.items, depth + 1);
        fragment.h = y - fragment.y - 2;
        y += 16;
      }
    }
  }

  function message(item) {
    const row = { type: 'message', id: item.id, from: item.from, to: item.to, style: item.style, status: item.status, time: item.time };
    if (spec.autonumber) row.number = ++number;
    const badge = row.number ? 24 : 0;
    const self = item.from === item.to;
    const from = actors[index.get(item.from)].x;
    const to = actors[index.get(item.to)].x;
    if (self) {
      const gapAfter = gaps[index.get(item.from)] ?? rightOverhang;
      row.lines = wrapText(item.label, LABEL, Math.max(90, Math.min(230, gapAfter - 46 - badge)), 3);
      const height = Math.max(24, row.lines.length * 16 + 4);
      const x1 = edgeOf(item.from, 1);
      Object.assign(row, { self: true, y: y + 4, x1, x2: x1, h: height, labelX: x1 + 32, labelY: y + 4 + height / 2 });
      y += height + 24;
    } else {
      const direction = to > from ? 1 : -1;
      row.lines = wrapText(item.label, LABEL, Math.abs(to - from) - 30 - badge, 3);
      const top = y;
      const lineY = top + row.lines.length * 16 + 6;
      const x1 = edgeOf(item.from, direction);
      if (item.style === 'return') {
        const x2 = edgeOf(item.to, -direction);
        Object.assign(row, { x1, x2 });
        close(item.from, lineY);
      } else {
        if (item.style === 'sync') {
          const x = actors[index.get(item.to)].x + open.get(item.to).length * 4 - ACTIVATION / 2;
          open.get(item.to).push({ x, y: lineY, item: item.id });
        }
        Object.assign(row, { x1, x2: edgeOf(item.to, -direction) });
      }
      const widest = widestLine(row.lines, LABEL) + badge;
      Object.assign(row, { y: lineY, h: lineY - top, labelX: Math.round((from + to) / 2 - widest / 2), labelY: top + 8 });
      y = lineY + 22;
    }
    rows.push(row);
  }

  place(spec.items, 0);
  for (const actor of spec.actors) while (open.get(actor.id).length) close(actor.id, y);

  const clean = (value) => JSON.parse(JSON.stringify(value, (key, entry) => (typeof entry === 'number' ? Math.round(entry * 10) / 10 : entry)));
  return clean({ width, height: y + 14, headerHeight: headerHeight + 12, timeX: MARGIN - 8, actors, rows, fragments, activations });
}
