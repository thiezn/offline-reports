/**
 * Orthogonal edge routing: A* over a sparse grid whose lines run just outside
 * every node. Costs discourage bends, crossings, running on top of other edges
 * and hugging group borders, so parallel edges spread out on their own.
 */
const CLEARANCE = 8;
const STUB = 16;
const TRACKS = [STUB, STUB + 11, STUB + 22];
const COST = { bend: 42, cross: 28, overlap: 3.2, overlapStart: 46, border: 1.6, header: 70 };
const PROXIMITY = 8;
const SIDES = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

/**
 * @param {object} input
 * @param {{id, from, to, direction: 'LR'|'TB'}[]} input.edges
 * @param {Map<string, {x,y,w,h,shape?}>} input.boxes nodes and groups
 * @param {Set<string>} input.groupIds
 * @param {Map<string, {x,y,w,h}>} input.headers group title areas
 * @returns {Map<string, [number, number][]>}
 */
export function routeEdges({ edges, boxes, groupIds, headers }) {
  const nodeBoxes = [...boxes].filter(([id]) => !groupIds.has(id));
  const plans = edges.map((edge) => plan(edge, boxes, nodeBoxes));
  assignPorts(plans, boxes);

  const xs = new Set();
  const ys = new Set();
  for (const [id, box] of boxes) {
    for (const offset of groupIds.has(id) ? [12, 23] : TRACKS) {
      xs.add(box.x - offset).add(box.x + box.w + offset);
      ys.add(box.y - offset).add(box.y + box.h + offset);
    }
    if (groupIds.has(id)) {
      xs.add(box.x + 10).add(box.x + box.w - 10);
      ys.add(box.y + box.h - 10);
    }
  }
  for (const { start, end } of plans) {
    for (const port of [start, end]) {
      xs.add(port.x).add(port.exit[0]);
      ys.add(port.y).add(port.exit[1]);
    }
  }
  const grid = new Grid([...xs].sort(ascending), [...ys].sort(ascending), nodeBoxes.map(([, box]) => box), [...groupIds].map((id) => boxes.get(id)), [...headers.values()]);

  const routes = new Map();
  const distance = ({ start, end }) => Math.abs(start.x - end.x) + Math.abs(start.y - end.y);
  const queue = plans.map((p, index) => ({ ...p, index })).sort((a, b) => distance(a) - distance(b) || a.index - b.index);
  for (const { edge, start, end } of queue) {
    const inner = grid.search(start, end) ?? elbow(start, end);
    grid.occupy(inner);
    routes.set(edge.id, simplify([[start.x, start.y], ...inner, [end.x, end.y]]));
  }
  return routes;
}

const ascending = (a, b) => a - b;
const centreOf = (box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const contains = (outer, inner) => outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

/** Chooses which side of each box the edge leaves and enters. */
function plan(edge, boxes, nodeBoxes) {
  const { direction } = edge;
  const s = boxes.get(edge.from);
  const t = boxes.get(edge.to);
  let sides;
  if (edge.from === edge.to) sides = ['right', 'top'];
  else if (contains(s, t) || contains(t, s)) {
    // Between a group and something inside it: leave through the nearest border.
    sides = direction === 'LR' ? ['left', 'left'] : ['top', 'top'];
  } else {
    const gapRight = t.x - (s.x + s.w);
    const gapLeft = s.x - (t.x + t.w);
    const gapDown = t.y - (s.y + s.h);
    const gapUp = s.y - (t.y + t.h);
    const room = 2 * STUB;
    const horizontal = gapRight >= room ? ['right', 'left'] : gapLeft >= room ? ['left', 'right'] : null;
    const vertical = gapDown >= room ? ['bottom', 'top'] : gapUp >= room ? ['top', 'bottom'] : null;
    const againstFlow = direction === 'LR' ? gapLeft >= room : gapUp >= room;
    sides = direction === 'LR' ? horizontal ?? vertical : vertical ?? horizontal;
    if (againstFlow && blocked(s, t, nodeBoxes)) {
      const middle = boundsCentre(nodeBoxes);
      if (direction === 'LR') {
        const side = (centreOf(s).y + centreOf(t).y) / 2 < middle.y - 1 ? 'top' : 'bottom';
        sides = [side, side];
      } else {
        const side = (centreOf(s).x + centreOf(t).x) / 2 < middle.x - 1 ? 'left' : 'right';
        sides = [side, side];
      }
    }
    sides ??= ['right', 'right'];
  }
  return { edge, start: { id: edge.from, side: sides[0] }, end: { id: edge.to, side: sides[1] } };
}

function boundsCentre(nodeBoxes) {
  const boxes = nodeBoxes.map(([, box]) => box);
  return {
    x: (Math.min(...boxes.map((b) => b.x)) + Math.max(...boxes.map((b) => b.x + b.w))) / 2,
    y: (Math.min(...boxes.map((b) => b.y)) + Math.max(...boxes.map((b) => b.y + b.h))) / 2,
  };
}

/** Does the straight line between two boxes run through a third? */
function blocked(s, t, nodeBoxes) {
  const a = centreOf(s);
  const b = centreOf(t);
  return nodeBoxes.some(([, box]) => {
    if (box === s || box === t) return false;
    for (let i = 1; i < 24; i++) {
      const x = a.x + ((b.x - a.x) * i) / 24;
      const y = a.y + ((b.y - a.y) * i) / 24;
      if (x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h) return true;
    }
    return false;
  });
}

/** Spreads the edges that share a side, ordered so that they do not cross at the node. */
function assignPorts(plans, boxes) {
  const bySide = new Map();
  for (const p of plans) {
    for (const [port, other] of [[p.start, p.end], [p.end, p.start]]) {
      const key = `${port.id}\n${port.side}`;
      if (!bySide.has(key)) bySide.set(key, []);
      bySide.get(key).push({ port, other });
    }
  }
  for (const ports of bySide.values()) {
    const { port: { id, side } } = ports[0];
    const box = boxes.get(id);
    const vertical = side === 'left' || side === 'right';
    const towards = ({ other }) => centreOf(boxes.get(other.id))[vertical ? 'y' : 'x'];
    ports.sort((a, b) => towards(a) - towards(b));
    const length = vertical ? box.h : box.w;
    const spacing = box.shape === 'diamond' ? 0 : Math.min(22, (length - 16) / Math.max(1, ports.length - 1));
    ports.forEach(({ port }, i) => {
      port.alone = ports.length === 1 && box.shape !== 'diamond';
      port.along = (vertical ? box.y + box.h / 2 : box.x + box.w / 2) + (i - (ports.length - 1) / 2) * spacing;
    });
  }
  // Straighten connections that would otherwise jog by a few pixels.
  for (const { start, end } of plans) {
    const facing = (start.side === 'left' || start.side === 'right') === (end.side === 'left' || end.side === 'right');
    const gap = Math.abs(start.along - end.along);
    if (!facing || start.id === end.id || gap === 0 || gap > 26) continue;
    for (const [mover, anchor] of [[end, start], [start, end]]) {
      const box = boxes.get(mover.id);
      const vertical = mover.side === 'left' || mover.side === 'right';
      const [low, size] = vertical ? [box.y, box.h] : [box.x, box.w];
      if (mover.alone && anchor.along > low + 9 && anchor.along < low + size - 9) {
        mover.along = anchor.along;
        break;
      }
    }
  }
  for (const { start, end } of plans) {
    for (const port of [start, end]) {
      const box = boxes.get(port.id);
      const [dx, dy] = SIDES[port.side];
      port.x = dx ? (dx > 0 ? box.x + box.w : box.x) : port.along;
      port.y = dy ? (dy > 0 ? box.y + box.h : box.y) : port.along;
      port.exit = [port.x + dx * STUB, port.y + dy * STUB];
    }
  }
}

class Grid {
  constructor(xs, ys, obstacles, groups, headers) {
    Object.assign(this, { xs, ys });
    this.nx = xs.length;
    this.ny = ys.length;
    const cells = this.nx * this.ny;
    // Index (ix, iy) describes the segment to the right (H) or downwards (V).
    this.blockedH = new Uint8Array(cells);
    this.blockedV = new Uint8Array(cells);
    this.usedH = new Float32Array(cells);
    this.usedV = new Float32Array(cells);
    this.softH = new Float32Array(cells);
    this.softV = new Float32Array(cells);
    const overlaps = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;
    for (let iy = 0; iy < this.ny; iy++) {
      for (let ix = 0; ix < this.nx; ix++) {
        const k = iy * this.nx + ix;
        const [x, y, right, down] = [xs[ix], ys[iy], xs[ix + 1], ys[iy + 1]];
        for (const o of obstacles) {
          const insideY = y > o.y - CLEARANCE && y < o.y + o.h + CLEARANCE;
          const insideX = x > o.x - CLEARANCE && x < o.x + o.w + CLEARANCE;
          if (insideY && right !== undefined && overlaps(x, right, o.x - CLEARANCE, o.x + o.w + CLEARANCE)) this.blockedH[k] = 1;
          if (insideX && down !== undefined && overlaps(y, down, o.y - CLEARANCE, o.y + o.h + CLEARANCE)) this.blockedV[k] = 1;
        }
        for (const g of groups) {
          if (right !== undefined && (Math.abs(y - g.y) < 6 || Math.abs(y - g.y - g.h) < 6) && overlaps(x, right, g.x, g.x + g.w)) this.softH[k] += (right - x) * COST.border;
          if (down !== undefined && (Math.abs(x - g.x) < 6 || Math.abs(x - g.x - g.w) < 6) && overlaps(y, down, g.y, g.y + g.h)) this.softV[k] += (down - y) * COST.border;
        }
        for (const h of headers) {
          if (right !== undefined && y > h.y && y < h.y + h.h && overlaps(x, right, h.x, h.x + h.w)) this.softH[k] += COST.header;
          if (down !== undefined && x > h.x && x < h.x + h.w && overlaps(y, down, h.y, h.y + h.h)) this.softV[k] += COST.header;
        }
      }
    }
  }

  search(start, end) {
    const { xs, ys, nx, ny } = this;
    const startAt = this.indexOf(start.exit);
    const goal = this.indexOf(end.exit);
    const gx = goal % nx;
    const gy = (goal - gx) / nx;
    const [startDirection, endDirection] = [directionOf(start.side), directionOf(end.side) ^ 1];
    const states = nx * ny * 4;
    const best = new Float64Array(states).fill(Infinity);
    const previous = new Int32Array(states).fill(-1);
    const heap = new Heap();
    const first = startAt * 4 + startDirection;
    best[first] = 0;
    heap.push(0, first);
    while (heap.size) {
      const state = heap.pop();
      const cell = state >> 2;
      const heading = state & 3;
      if (cell === goal && heading === endDirection) return this.trace(state, previous, first);
      const ix = cell % nx;
      const iy = (cell - ix) / nx;
      for (let d = 0; d < 4; d++) {
        if (d === (heading ^ 1)) continue;
        // Directions: 0 right, 1 left, 2 down, 3 up.
        const nextX = ix + (d === 0 ? 1 : d === 1 ? -1 : 0);
        const nextY = iy + (d === 2 ? 1 : d === 3 ? -1 : 0);
        if (d !== heading) {
          // Turning happens in place, which lets the goal demand a final heading.
          this.relax(state, cell * 4 + d, COST.bend, best, previous, heap, Math.abs(xs[ix] - xs[gx]) + Math.abs(ys[iy] - ys[gy]));
          continue;
        }
        if (nextX < 0 || nextY < 0 || nextX >= nx || nextY >= ny) continue;
        const horizontal = d < 2;
        const k = (d === 3 ? nextY : iy) * nx + (d === 1 ? nextX : ix);
        if (horizontal ? this.blockedH[k] : this.blockedV[k]) continue;
        const length = horizontal ? Math.abs(xs[nextX] - xs[ix]) : Math.abs(ys[nextY] - ys[iy]);
        const used = horizontal ? this.usedH[k] : this.usedV[k];
        let step = length + (horizontal ? this.softH[k] : this.softV[k]) + (used ? used * (length * COST.overlap + COST.overlapStart) : 0);
        const target = nextY * nx + nextX;
        if (horizontal) {
          if (this.usedV[target] >= 1 && nextY > 0 && this.usedV[target - nx] >= 1) step += COST.cross;
        } else if (this.usedH[target] >= 1 && nextX > 0 && this.usedH[target - 1] >= 1) step += COST.cross;
        this.relax(state, target * 4 + d, step, best, previous, heap, Math.abs(xs[nextX] - xs[gx]) + Math.abs(ys[nextY] - ys[gy]));
      }
    }
    return null;
  }

  relax(from, to, step, best, previous, heap, estimate) {
    const total = best[from] + step;
    if (total >= best[to]) return;
    best[to] = total;
    previous[to] = from;
    heap.push(total + estimate, to);
  }

  trace(state, previous, first) {
    const points = [];
    for (let s = state; ; s = previous[s]) {
      const cell = s >> 2;
      const ix = cell % this.nx;
      points.push([this.xs[ix], this.ys[(cell - ix) / this.nx]]);
      if (s === first) break;
    }
    return simplify(points.reverse());
  }

  /** Marks a route as used, including neighbouring tracks too close to tell apart. */
  occupy(points) {
    for (let i = 0; i + 1 < points.length; i++) {
      const [[x1, y1], [x2, y2]] = [points[i], points[i + 1]];
      const horizontal = y1 === y2;
      const [low, high] = horizontal ? [Math.min(x1, x2), Math.max(x1, x2)] : [Math.min(y1, y2), Math.max(y1, y2)];
      const [along, across] = horizontal ? [this.xs, this.ys] : [this.ys, this.xs];
      const used = horizontal ? this.usedH : this.usedV;
      across.forEach((track, t) => {
        const distance = Math.abs(track - (horizontal ? y1 : x1));
        if (distance > PROXIMITY) return;
        for (let a = 0; a + 1 < along.length; a++) {
          if (along[a] >= low && along[a + 1] <= high) used[horizontal ? t * this.nx + a : a * this.nx + t] += distance === 0 ? 1 : 0.6;
        }
      });
    }
  }

  indexOf([x, y]) {
    return this.ys.indexOf(y) * this.nx + this.xs.indexOf(x);
  }
}

const directionOf = (side) => ({ right: 0, left: 1, bottom: 2, top: 3 })[side];

class Heap {
  constructor() {
    this.keys = [];
    this.values = [];
  }
  get size() {
    return this.keys.length;
  }
  push(key, value) {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      values[i] = values[parent];
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }
  pop() {
    const { keys, values } = this;
    const result = values[0];
    const key = keys.pop();
    const value = values.pop();
    const n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= key) break;
        keys[i] = keys[child];
        values[i] = values[child];
        i = child;
      }
      keys[i] = key;
      values[i] = value;
    }
    return result;
  }
}

/** Fallback when boxes are too tightly packed for any clear path. */
function elbow(start, end) {
  const [[x1, y1], [x2, y2]] = [start.exit, end.exit];
  const horizontal = start.side === 'left' || start.side === 'right';
  const middle = horizontal ? [[(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2]] : [[x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2]];
  return simplify([start.exit, ...middle, end.exit]);
}

/** Drops repeated and collinear points. */
export function simplify(points) {
  const out = [];
  for (const point of points) {
    const last = out.at(-1);
    if (last && last[0] === point[0] && last[1] === point[1]) continue;
    const before = out.at(-2);
    if (before && ((before[0] === last[0] && last[0] === point[0]) || (before[1] === last[1] && last[1] === point[1]))) out.pop();
    out.push(point);
  }
  return out;
}
