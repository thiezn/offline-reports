/**
 * Layered layout in the Sugiyama tradition, applied recursively: every group is
 * laid out on its own and then takes part in its parent as a single box. Groups
 * can therefore never overlap, at any nesting depth.
 *
 * Per container: break cycles, rank, insert placeholders for long edges, order
 * by barycenter, then assign coordinates by isotonic regression. A final
 * hill-climb swaps neighbours wherever that shortens or untangles edges that
 * cross container borders, which the recursion alone cannot see.
 */
const ROOT = '';
const PLACEHOLDER = 14;
const GROUP_PAD = 20;
const GROUP_HEADER = 34;

/**
 * @param {object} graph
 * @param {{id, parent?, direction?, columns?, minWidth}[]} graph.groups
 * @param {{id, parent?, w, h, rank?}[]} graph.nodes
 * @param {{from, to, labelW, labelH}[]} graph.edges
 * @param {'LR'|'TB'} graph.direction
 * @returns {Map<string, {x, y, w, h}>} absolute boxes for nodes and groups
 */
export function layeredLayout({ groups, nodes, edges, direction }) {
  const parentOf = new Map([...groups, ...nodes].map((item) => [item.id, item.parent ?? ROOT]));
  const containers = new Map([[ROOT, { id: ROOT, children: [], direction }]]);
  for (const group of groups) containers.set(group.id, { ...group, children: [], direction: group.direction });
  for (const item of [...groups, ...nodes]) containers.get(item.parent ?? ROOT).children.push(item.id);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));

  const pathTo = (id) => {
    const path = [id];
    while (parentOf.get(path[0]) !== undefined && path[0] !== ROOT) path.unshift(parentOf.get(path[0]));
    return path; // ROOT … id
  };

  // Lift each edge to the container in which its two endpoints part ways.
  for (const container of containers.values()) container.edges = [];
  for (const edge of edges) {
    const from = pathTo(edge.from);
    const to = pathTo(edge.to);
    let depth = 0;
    while (from[depth + 1] !== undefined && from[depth + 1] === to[depth + 1]) depth++;
    const a = from[depth + 1];
    const b = to[depth + 1];
    if (a !== undefined && b !== undefined) containers.get(from[depth]).edges.push({ a, b, labelW: edge.labelW, labelH: edge.labelH });
  }

  // Children before parents.
  const order = [];
  (function visit(id) {
    for (const child of containers.get(id).children) if (containers.has(child)) visit(child);
    order.push(containers.get(id));
  })(ROOT);
  const position = new Map(nodes.map((node, i) => [node.id, i]));
  const firstNode = (id) => position.get(id) ?? Math.min(nodes.length, ...containers.get(id).children.map(firstNode));
  const inherit = (container) => container.direction ?? inherit(containers.get(parentOf.get(container.id)));
  for (const container of order) {
    container.flow = inherit(container);
    container.groupIds = new Set(container.children.filter((id) => containers.has(id)));
    prepare(container, nodeById, firstNode);
  }

  const place = () => {
    const size = new Map(nodes.map((node) => [node.id, { w: node.w, h: node.h }]));
    const local = new Map();
    for (const container of order) {
      const extent = arrange(container, size, local);
      if (container.id === ROOT) continue;
      const empty = container.children.length === 0;
      size.set(container.id, {
        w: Math.max(container.minWidth, (empty ? 120 : extent.w) + 2 * GROUP_PAD),
        h: (empty ? 24 : extent.h) + GROUP_PAD + GROUP_HEADER,
      });
      const slack = (size.get(container.id).w - 2 * GROUP_PAD - extent.w) / 2;
      for (const child of container.children) {
        const box = local.get(child);
        box.x += GROUP_PAD + slack;
        box.y += GROUP_HEADER;
      }
    }
    const boxes = new Map();
    for (const container of [...order].reverse()) {
      const origin = boxes.get(container.id) ?? { x: 0, y: 0 };
      for (const child of container.children) {
        const { x, y } = local.get(child);
        boxes.set(child, { x: origin.x + x, y: origin.y + y, ...size.get(child) });
      }
    }
    return boxes;
  };

  let boxes = place();
  let best = cost(boxes, edges);
  // Large graphs get fewer attempts; the barycenter ordering already carries them.
  const load = order.reduce((total, container) => total + container.layers.flat().length, 0);
  let budget = Math.round(Math.min(900, Math.max(60, 50000 / load)));
  for (let pass = 0, improved = true; improved && pass < 8; pass++) {
    improved = false;
    for (const container of order) {
      for (const layer of container.layers) {
        for (let i = 0; i + 1 < layer.length && budget > 0; i++) {
          budget--;
          [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
          const candidate = place();
          const score = cost(candidate, edges);
          if (score < best - 0.5) {
            [boxes, best, improved] = [candidate, score, true];
          } else [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
        }
      }
    }
  }
  return boxes;
}

/** Ranks and initial ordering of one container; independent of sizes. */
function prepare(container, nodeById, firstNode) {
  const { children, edges } = container;
  const links = [];
  const seen = new Set();
  for (const { a, b } of edges) {
    if (a === b || seen.has(`${a}\n${b}`)) continue;
    seen.add(`${a}\n${b}`);
    links.push({ a, b });
  }
  container.grid = links.length === 0 && children.every((id) => nodeById.get(id)?.rank === undefined) && children.length > 1;
  if (container.grid) {
    const fallback = children.length <= 4 ? (container.flow === 'LR' ? 1 : children.length) : Math.ceil(Math.sqrt(children.length));
    container.gridColumns = Math.min(container.columns ?? fallback, children.length);
    container.layers = [[...children]];
    container.adjacent = new Map();
    return;
  }

  // Cycle removal: reverse edges that point back along the depth-first stack.
  const outgoing = new Map(children.map((id) => [id, []]));
  for (const link of links) outgoing.get(link.a).push(link);
  const state = new Map();
  const hasIncoming = new Set(links.map((link) => link.b));
  const visit = (id) => {
    state.set(id, 'open');
    for (const link of outgoing.get(id)) {
      if (state.get(link.b) === 'open') link.reversed = true;
      else if (!state.has(link.b)) visit(link.b);
    }
    state.set(id, 'done');
  };
  for (const id of children) if (!hasIncoming.has(id) && !state.has(id)) visit(id);
  // Whatever is left sits on a cycle; enter it where the author did, at the node defined first.
  for (const id of [...children].sort((x, y) => firstNode(x) - firstNode(y))) if (!state.has(id)) visit(id);
  const forward = links.map(({ a, b, reversed }) => (reversed ? { a: b, b: a } : { a, b }));

  // Longest-path ranks, honouring minimum ranks given by the author.
  const rank = new Map(children.map((id) => [id, nodeById.get(id)?.rank ?? 0]));
  for (let round = 0, changed = true; changed && round <= children.length; round++) {
    changed = false;
    for (const { a, b } of forward) {
      if (rank.get(b) < rank.get(a) + 1) {
        rank.set(b, rank.get(a) + 1);
        changed = true;
      }
    }
  }
  // Pull pure sources towards their targets so that edges stay short.
  for (const id of [...children].reverse()) {
    if (nodeById.get(id)?.rank !== undefined) continue;
    const out = forward.filter((link) => link.a === id);
    if (out.length && !forward.some((link) => link.b === id)) rank.set(id, Math.min(...out.map((link) => rank.get(link.b))) - 1);
  }
  const used = [...new Set(rank.values())].sort((x, y) => x - y);
  for (const [id, value] of rank) rank.set(id, used.indexOf(value));

  const layers = used.map(() => []);
  const connectedFirst = [...children].sort((x, y) => Number(isolated(x)) - Number(isolated(y)));
  function isolated(id) {
    return !links.some((link) => link.a === id || link.b === id);
  }
  const placed = new Set();
  const follow = (id) => {
    if (placed.has(id)) return;
    placed.add(id);
    layers[rank.get(id)].push(id);
    for (const link of forward) if (link.a === id) follow(link.b);
  };
  connectedFirst.forEach(follow);

  const adjacent = new Map(children.map((id) => [id, { before: [], after: [] }]));
  let counter = 0;
  for (const { a, b } of forward) {
    let previous = a;
    for (let r = rank.get(a) + 1; r < rank.get(b); r++) {
      const id = `\u0000${container.id}\u0000${counter++}`;
      layers[r].push(id);
      adjacent.set(id, { before: [previous], after: [] });
      adjacent.get(previous).after.push(id);
      previous = id;
    }
    adjacent.get(previous).after.push(b);
    adjacent.get(b).before.push(previous);
  }
  container.adjacent = adjacent;
  container.layers = orderLayers(layers, adjacent);
}

function orderLayers(layers, adjacent) {
  let current = layers.map((layer) => [...layer]);
  let best = current.map((layer) => [...layer]);
  let fewest = countCrossings(best, adjacent);
  for (let sweep = 0; sweep < 16 && fewest > 0; sweep++) {
    const down = sweep % 2 === 0;
    const sequence = down ? current.map((_, i) => i).slice(1) : current.map((_, i) => i).slice(0, -1).reverse();
    for (const r of sequence) {
      const reference = new Map(current[r + (down ? -1 : 1)].map((id, index) => [id, index]));
      const weight = new Map(current[r].map((id, index) => {
        const neighbours = adjacent.get(id)[down ? 'before' : 'after'].map((other) => reference.get(other)).filter((v) => v !== undefined);
        return [id, neighbours.length ? neighbours.reduce((x, y) => x + y, 0) / neighbours.length : index];
      }));
      current[r] = current[r].map((id, index) => ({ id, index })).sort((x, y) => weight.get(x.id) - weight.get(y.id) || x.index - y.index).map(({ id }) => id);
    }
    const crossings = countCrossings(current, adjacent);
    if (crossings < fewest) {
      fewest = crossings;
      best = current.map((layer) => [...layer]);
    }
  }
  return best;
}

function countCrossings(layers, adjacent) {
  let total = 0;
  for (let r = 0; r + 1 < layers.length; r++) {
    const position = new Map(layers[r + 1].map((id, index) => [id, index]));
    const segments = layers[r].flatMap((id, index) => adjacent.get(id).after.map((other) => [index, position.get(other)]));
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        if ((segments[i][0] - segments[j][0]) * (segments[i][1] - segments[j][1]) < 0) total++;
      }
    }
  }
  return total;
}

/** Assigns local coordinates to a container's children and returns their extent. */
function arrange(container, size, local) {
  const horizontal = container.flow === 'LR';
  if (container.grid) return arrangeGrid(container, size, local);
  const main = (id) => (size.has(id) ? size.get(id)[horizontal ? 'w' : 'h'] : 0);
  const cross = (id) => (size.has(id) ? size.get(id)[horizontal ? 'h' : 'w'] : PLACEHOLDER);
  const gapBetween = (a, b) => {
    const placeholder = !size.has(a) || !size.has(b);
    return placeholder ? 16 : (horizontal ? 30 : 38) + (container.groupIds.has(a) || container.groupIds.has(b) ? 6 : 0);
  };
  const { layers, adjacent } = container;
  // The sweeps below run for every candidate ordering, so they work on plain arrays.
  const ids = layers.flat();
  const indexOf = new Map(ids.map((id, i) => [id, i]));
  const extent = ids.map(cross);
  const near = ids.map((id) => ['before', 'after'].map((side) => adjacent.get(id)[side].map((other) => indexOf.get(other))));
  const position = new Float64Array(ids.length);
  let first = 0;
  const rows = layers.map((layer) => {
    const row = { start: first, count: layer.length, offsets: new Float64Array(layer.length) };
    for (let i = 1; i < layer.length; i++) {
      row.offsets[i] = row.offsets[i - 1] + extent[first + i - 1] / 2 + gapBetween(layer[i - 1], layer[i]) + extent[first + i] / 2;
    }
    const middle = (row.offsets[layer.length - 1] + (extent[first + layer.length - 1] - extent[first]) / 2) / 2;
    for (let i = 0; i < layer.length; i++) position[first + i] = row.offsets[i] - middle;
    first += layer.length;
    return row;
  });
  const settle = ({ start: from, count, offsets }, sides) => {
    const desired = new Float64Array(count);
    const weights = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      let links = 0;
      for (const side of sides) {
        for (const other of near[from + i][side]) {
          sum += position[other];
          links++;
        }
      }
      desired[i] = (links ? sum / links : position[from + i]) - offsets[i];
      weights[i] = links ? (size.has(ids[from + i]) ? 1 : 2) : 0.05;
    }
    const fitted = isotonic(desired, weights);
    for (let i = 0; i < count; i++) position[from + i] = fitted[i] + offsets[i];
  };
  for (let sweep = 0; sweep < 10; sweep++) {
    for (const row of rows) settle(row, [0]);
    for (let r = rows.length - 1; r >= 0; r--) settle(rows[r], [1]);
    for (const row of rows) settle(row, [0, 1]);
  }
  const centre = new Map(ids.map((id, i) => [id, position[i]]));

  const rankOf = new Map(layers.flatMap((layer, r) => layer.map((id) => [id, r])));
  const depth = layers.map((layer) => Math.max(...layer.map(main)));
  let cursor = 0;
  const start = layers.map((_, r) => {
    const at = cursor;
    const passing = container.edges.filter(({ a, b }) => Math.min(rankOf.get(a), rankOf.get(b)) <= r && Math.max(rankOf.get(a), rankOf.get(b)) > r);
    const label = Math.max(0, ...passing.map((edge) => (horizontal ? edge.labelW : edge.labelH)));
    cursor += depth[r] + Math.max(horizontal ? 64 : 58, label ? label + (horizontal ? 44 : 50) : 0) + 7 * Math.min(8, Math.max(0, passing.length - 2));
    return at;
  });

  let low = Infinity;
  let high = -Infinity;
  for (const id of container.children) {
    low = Math.min(low, centre.get(id) - cross(id) / 2);
    high = Math.max(high, centre.get(id) + cross(id) / 2);
  }
  for (const id of container.children) {
    const r = rankOf.get(id);
    const along = start[r] + (depth[r] - main(id)) / 2;
    const across = centre.get(id) - cross(id) / 2 - low;
    local.set(id, horizontal ? { x: along, y: across } : { x: across, y: along });
  }
  if (!container.children.length) return { w: 0, h: 0 };
  const length = start.at(-1) + depth.at(-1);
  return horizontal ? { w: length, h: high - low } : { w: high - low, h: length };
}

function arrangeGrid(container, size, local) {
  const columns = container.gridColumns;
  const ids = container.layers[0];
  const widths = Array(columns).fill(0);
  const heights = [];
  ids.forEach((id, i) => {
    const row = Math.floor(i / columns);
    widths[i % columns] = Math.max(widths[i % columns], size.get(id).w);
    heights[row] = Math.max(heights[row] ?? 0, size.get(id).h);
  });
  const gapX = 40;
  const gapY = 30;
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  ids.forEach((id, i) => {
    const column = i % columns;
    const row = Math.floor(i / columns);
    local.set(id, {
      x: sum(widths.slice(0, column)) + column * gapX + (widths[column] - size.get(id).w) / 2,
      y: sum(heights.slice(0, row)) + row * gapY + (heights[row] - size.get(id).h) / 2,
    });
  });
  return { w: sum(widths) + (columns - 1) * gapX, h: sum(heights) + (heights.length - 1) * gapY };
}

/** Weighted least-squares fit of a non-decreasing sequence (pool adjacent violators). */
export function isotonic(values, weights) {
  const sums = [];
  const totals = [];
  const counts = [];
  for (let i = 0; i < values.length; i++) {
    let sum = values[i] * weights[i];
    let weight = weights[i];
    let count = 1;
    while (sums.length && sums.at(-1) / totals.at(-1) > sum / weight) {
      sum += sums.pop();
      weight += totals.pop();
      count += counts.pop();
    }
    sums.push(sum);
    totals.push(weight);
    counts.push(count);
  }
  return sums.flatMap((sum, i) => Array(counts[i]).fill(sum / totals[i]));
}

function cost(boxes, edges) {
  const lines = edges.filter((edge) => edge.from !== edge.to).map((edge) => {
    const a = boxes.get(edge.from);
    const b = boxes.get(edge.to);
    return { edge, x1: a.x + a.w / 2, y1: a.y + a.h / 2, x2: b.x + b.w / 2, y2: b.y + b.h / 2 };
  });
  let total = 0;
  lines.forEach((line, i) => {
    total += Math.abs(line.x1 - line.x2) + Math.abs(line.y1 - line.y2);
    for (let j = i + 1; j < lines.length; j++) if (intersects(line, lines[j])) total += 160;
  });
  return total;
}

function intersects(p, q) {
  const shared = [p.edge.from, p.edge.to].some((id) => id === q.edge.from || id === q.edge.to);
  if (shared) return false;
  const side = (ax, ay, bx, by, cx, cy) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
  return side(p.x1, p.y1, p.x2, p.y2, q.x1, q.y1) !== side(p.x1, p.y1, p.x2, p.y2, q.x2, q.y2) &&
    side(q.x1, q.y1, q.x2, q.y2, p.x1, p.y1) !== side(q.x1, q.y1, q.x2, q.y2, p.x2, p.y2);
}
