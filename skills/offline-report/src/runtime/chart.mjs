import { formatValue, parseTime } from '../shared/format.mjs';
import { walkPath } from '../shared/pointer.mjs';
import { clamp, h, hideTooltip, iconSvg, observeWidth, s, showTooltip } from './dom.mjs';
import { readSource } from './payloads.mjs';
import { createTable } from './table.mjs';

const TICKS = 5;
const at = (row, field) => walkPath(row, field.split('.'));
const color = (slot) => `var(--series-${slot})`;
const labelWidth = (text) => String(text).length * 6.6;

/** Round steps covering [low, high] with exactly `count` intervals, or about five when not given. */
export function niceScale(low, high, count) {
  const span = high - low || Math.abs(high) || 1;
  const steps = [1, 2, 2.5, 5, 10];
  let magnitude = 10 ** Math.floor(Math.log10(span / (count ?? TICKS)));
  for (let guard = 0; guard < 4; guard++, magnitude *= 10) {
    for (const base of steps) {
      const step = base * magnitude;
      const from = Math.floor(low / step + 1e-9) * step;
      const needed = Math.ceil((high - from) / step - 1e-9);
      if (needed <= (count ?? TICKS + 1)) return { from, step, count: count ?? Math.max(1, needed) };
    }
  }
  return { from: low, step: span / TICKS, count: TICKS };
}

export function createChart(model) {
  const rows = readSource(model.source);
  const view = { el: null, naturalWidth: 560 };
  const hidden = new Set();
  let focused = null;
  const plot = h('div', { class: 'chart-plot' });
  const legend = h('div', { class: 'legend', role: 'group', 'aria-label': 'Series' });
  const dataButton = h('button', { type: 'button', class: 'button', 'aria-pressed': 'false', onclick: toggleTable }, iconSvg('ui-table'), 'Data');
  const graphic = h('div', {}, plot, legend);
  const el = h('div', { class: 'chart' }, h('div', { class: 'chart-tools' }, dataButton), graphic);
  view.el = el;
  const engine = model.type === 'pie' ? createPie() : createCartesian();
  let table = null;
  let width = 0;

  function toggleTable() {
    const show = dataButton.getAttribute('aria-pressed') !== 'true';
    dataButton.setAttribute('aria-pressed', show);
    if (show && !table) {
      table = createTable({ source: model.source, columns: engine.columns(), pageSize: 10, name: model.title });
      el.append(table.el);
    }
    if (table) table.el.hidden = !show;
    graphic.hidden = show;
  }

  /** Click toggles one entry; double-click isolates it, or brings everything back. */
  function renderLegend(entries) {
    const ids = entries.map((entry) => entry.id);
    legend.replaceChildren(...entries.map((entry) => h('button', {
      type: 'button', class: 'legend-item', 'aria-pressed': !hidden.has(entry.id), title: 'Click to show or hide, double-click to isolate',
      onclick: (event) => {
        if (event.detail > 1) return;
        if (!hidden.delete(entry.id)) hidden.add(entry.id);
        if (hidden.size === ids.length) hidden.clear();
        update();
        legend.children[ids.indexOf(entry.id)].focus();
      },
      ondblclick: () => {
        const alone = ids.every((id) => (id === entry.id) !== hidden.has(id));
        hidden.clear();
        if (!alone) ids.filter((id) => id !== entry.id).forEach((id) => hidden.add(id));
        update();
      },
    }, entry.swatch, h('span', {}, entry.label), entry.value && h('strong', {}, entry.value))));
  }

  function update() {
    if (!width) return;
    hideTooltip();
    engine.draw(width);
    highlight();
  }
  function highlight() {
    el.classList.toggle('is-playing', !!focused);
    for (const mark of plot.querySelectorAll('[data-x], [data-series], [data-y]')) {
      const { x, series, y } = mark.dataset;
      const hit = focused && (focused.has(`x:${x}`) || focused.has(`series:${series}`) || focused.has(`${series}@${x}`) || focused.has(`y:${y}`));
      // A focused column also keeps the lines running through it visible.
      const partial = focused && x === undefined && series !== undefined && [...focused].some((target) => target.startsWith('x:') || target.startsWith(`${series}@`));
      mark.classList.toggle('is-focus', !!hit);
      mark.classList.toggle('is-partial', !!partial && !hit);
    }
  }

  /* ------------------------------------------------------------ cartesian */

  function createCartesian() {
    const all = model.series;
    const xText = rows.map((row) => String(at(row, model.x)));
    const xShown = rows.map((row) => formatValue(at(row, model.x), model.xFormat));
    const xNumber = rows.map((row, i) => (model.xType === 'time' ? parseTime(at(row, model.x)) : model.xType === 'linear' ? at(row, model.x) : i));
    let hover = null;
    const swatch = (entry) => {
      const shape = entry.type === 'bar' ? s('rect', { x: 1, y: 2, width: 12, height: 10, rx: 2 }) : s('path', { d: 'M0 7h14', 'stroke-dasharray': entry.dashed ? '4 3' : undefined });
      const icon = s('svg', { class: `swatch swatch-${entry.type}`, viewBox: '0 0 14 14', 'aria-hidden': 'true' }, shape);
      icon.style.setProperty('--color', color(entry.color));
      return icon;
    };

    function axisFor(name, visible, count) {
      const members = visible.filter((entry) => entry.axis === name);
      if (!members.length) return null;
      const options = model.axes[name] ?? {};
      let low = Infinity;
      let high = -Infinity;
      const include = (value) => {
        if (typeof value !== 'number') return;
        low = Math.min(low, value);
        high = Math.max(high, value);
      };
      rows.forEach((row) => {
        const stacks = {};
        for (const entry of members) {
          const value = at(row, entry.field);
          if (entry.type === 'bar') {
            include(0);
            if (entry.stack && typeof value === 'number') {
              const key = `${entry.stack}${value < 0 ? '-' : '+'}`;
              stacks[key] = (stacks[key] ?? 0) + value;
              include(stacks[key]);
              continue;
            }
          }
          include(value);
          entry.band?.forEach((field) => include(at(row, field)));
        }
      });
      for (const annotation of model.annotations) if (annotation.y !== undefined && annotation.axis === name) include(annotation.y);
      if (low === Infinity) [low, high] = [0, 1];
      // Start at zero unless the data is a narrow range far away from it.
      if (low > 0 && low < high * 0.6) low = 0;
      const scale = niceScale(options.min ?? low, options.max ?? high, count);
      const from = options.min ?? scale.from;
      const to = options.max ?? scale.from + scale.step * scale.count;
      const ticks = [];
      if (options.min === undefined && options.max === undefined) for (let i = 0; i <= scale.count; i++) ticks.push(scale.from + i * scale.step);
      else if (count) for (let i = 0; i <= count; i++) ticks.push(from + ((to - from) * i) / count);
      else for (let value = Math.ceil(from / scale.step - 1e-9) * scale.step; value <= to + scale.step * 1e-6; value += scale.step) ticks.push(value);
      const format = options.format ?? members[0].format;
      const tidy = (value) => Number(value.toPrecision(12));
      return { from, to, ticks: ticks.map(tidy), label: options.label, text: ticks.map((value) => formatValue(tidy(value), format)), count: ticks.length - 1 };
    }

    function rowsForTooltip(i, visible) {
      return [h('div', { class: 'tooltip-title' }, xShown[i]), ...visible.flatMap((entry) => {
        const value = at(rows[i], entry.field);
        const band = entry.band?.map((field) => formatValue(at(rows[i], field), entry.format)).join(' – ');
        return [h('div', { class: 'tooltip-row' }, swatch(entry), h('strong', {}, formatValue(value, entry.format)), h('span', {}, entry.label, band && h('small', {}, ` ${band}`)))];
      }), ...model.annotations.filter((annotation) => String(annotation.x) === xText[i]).map((annotation) => h('div', { class: 'tooltip-note' }, annotation.label))];
    }

    function draw(total) {
      const visible = all.filter((entry) => !hidden.has(entry.id));
      renderLegend(all.map((entry) => ({ id: entry.id, label: entry.label + (model.axes.right && entry.axis === 'right' ? ' (right)' : ''), swatch: swatch(entry) })));
      legend.hidden = all.length < 2;
      if (model.horizontal) return drawHorizontal(total, visible);

      const left = axisFor('left', visible);
      const right = axisFor('right', visible, left?.count);
      const main = left ?? right;
      const marginOf = (axis) => (axis ? Math.max(...axis.text.map(labelWidth)) + 14 + (axis.label ? 20 : 0) : 12);
      const margin = { top: model.annotations.some((annotation) => annotation.x !== undefined) ? 26 : 14, left: marginOf(left), right: Math.max(marginOf(right), 14), bottom: 28 + (model.xLabel ? 20 : 0) };
      const w = Math.max(80, total - margin.left - margin.right);
      const height = Math.max(100, (el.closest('.is-expanded') ? Math.max(model.height, innerHeight - 300) : model.height) - margin.top - margin.bottom);
      const categorical = model.xType === 'category';
      const bars = visible.filter((entry) => entry.type === 'bar');
      const step = w / rows.length;
      const [x0, x1] = [xNumber[0], xNumber.at(-1)];
      // Without bars, points run edge to edge.
      const edgeToEdge = !categorical || !bars.length;
      const pad = edgeToEdge ? Math.min(16, w / 20) : 0;
      const xOf = (i) => margin.left + (edgeToEdge ? (rows.length < 2 ? w / 2 : pad + ((xNumber[i] - x0) / (x1 - x0 || 1)) * (w - 2 * pad)) : (i + 0.5) * step);
      const yOf = (axis, value) => margin.top + height - ((value - axis.from) / (axis.to - axis.from || 1)) * height;
      const axisOf = (entry) => (entry.axis === 'right' ? right : left);
      const svg = s('svg', { width: total, height: margin.top + height + margin.bottom, role: 'img', 'aria-label': `${model.title ?? 'Chart'}. Use the Data button for the values.`, tabindex: 0 });

      main.ticks.forEach((tick) => svg.append(s('line', { class: 'grid-line', x1: margin.left, x2: margin.left + w, y1: yOf(main, tick), y2: yOf(main, tick) })));
      for (const [axis, side] of [[left, -1], [right, 1]]) {
        if (!axis) continue;
        const x = side < 0 ? margin.left - 9 : margin.left + w + 9;
        axis.ticks.forEach((tick, i) => svg.append(s('text', { class: 'tick', x, y: yOf(axis, tick) + 4, 'text-anchor': side < 0 ? 'end' : 'start' }, axis.text[i])));
        if (axis.label) {
          const lx = side < 0 ? 11 : total - 11;
          svg.append(s('text', { class: 'axis-label', transform: `translate(${lx} ${margin.top + height / 2}) rotate(${side * 90})`, 'text-anchor': 'middle' }, axis.label));
        }
      }
      if (main.from <= 0 && main.to >= 0) svg.append(s('line', { class: 'base-line', x1: margin.left, x2: margin.left + w, y1: yOf(main, 0), y2: yOf(main, 0) }));

      // Thin out labels until neighbours clear each other; keep the last one when it fits.
      const widest = Math.max(...xShown.map(labelWidth)) + 14;
      const spacing = rows.length > 1 ? Math.abs(xOf(rows.length - 1) - xOf(0)) / (rows.length - 1) : w;
      const every = Math.max(1, Math.ceil(widest / spacing));
      let previous = -Infinity;
      xShown.forEach((text, i) => {
        if (i % every || xOf(i) - previous < widest * 0.9) return;
        previous = xOf(i);
        const half = labelWidth(text) / 2;
        svg.append(s('text', { class: 'tick', x: clamp(xOf(i), half, total - half), y: margin.top + height + 19, 'text-anchor': 'middle' }, text));
      });
      if (model.xLabel) svg.append(s('text', { class: 'axis-label', x: margin.left + w / 2, y: margin.top + height + 42, 'text-anchor': 'middle' }, model.xLabel));

      const cursor = s('g', { class: 'cursor' });
      svg.append(cursor);

      if (bars.length) {
        const slots = [...new Set(bars.map((entry) => entry.stack ?? entry.id))];
        const barWidth = clamp((step * 0.72) / slots.length - 2, 2, 30);
        const group = slots.length * (barWidth + 2) - 2;
        rows.forEach((row, i) => {
          const sums = {};
          bars.forEach((entry) => {
            const value = at(row, entry.field);
            if (typeof value !== 'number' || value === 0) return;
            const slot = slots.indexOf(entry.stack ?? entry.id);
            const key = `${slot}${value < 0}`;
            const base = sums[key] ?? 0;
            sums[key] = base + value;
            const last = !bars.slice(bars.indexOf(entry) + 1).some((other) => entry.stack && other.stack === entry.stack && Math.sign(at(row, other.field) || 0) === Math.sign(value));
            const axis = axisOf(entry);
            const [start, end] = [yOf(axis, clamp(base, axis.from, axis.to)), yOf(axis, clamp(sums[key], axis.from, axis.to))];
            const gap = base ? 2 : 0;
            const size = Math.max(1, Math.abs(end - start) - gap);
            const x = xOf(i) - group / 2 + slot * (barWidth + 2);
            const r = last ? Math.min(3.5, barWidth / 2, size) : 0;
            const up = value > 0;
            const foot = up ? end + size : end - size;
            const bend = end + (up ? r : -r);
            const d = `M${x} ${foot}V${bend}Q${x} ${end} ${x + r} ${end}H${x + barWidth - r}Q${x + barWidth} ${end} ${x + barWidth} ${bend}V${foot}Z`;
            svg.append(s('path', { class: 'bar', d, 'data-x': xText[i], 'data-series': entry.id, style: `fill:${color(entry.color)};--opacity:${entry.opacity ?? 1}` }));
          });
        });
      }

      const lines = visible.filter((entry) => entry.type === 'line');
      const runs = (pick) => {
        const out = [[]];
        rows.forEach((row, i) => (pick(row) ? out.at(-1).push(i) : out.at(-1).length && out.push([])));
        return out.filter((run) => run.length);
      };
      const trace = (indices, axis, field) => indices.map((i) => `${xOf(i).toFixed(1)} ${yOf(axis, clamp(at(rows[i], field), axis.from, axis.to)).toFixed(1)}`).join('L');
      for (const entry of lines) {
        const axis = axisOf(entry);
        const style = `--color:${color(entry.color)}`;
        if (entry.band) {
          const [low, high] = entry.band;
          for (const run of runs((row) => typeof at(row, low) === 'number' && typeof at(row, high) === 'number')) {
            svg.append(s('path', { class: 'area', 'data-series': entry.id, d: `M${trace(run, axis, high)}L${trace([...run].reverse(), axis, low)}Z`, style: `${style};--opacity:${entry.opacity ?? 0.16}` }));
          }
        }
        if (entry.area) {
          const floor = yOf(axis, clamp(0, axis.from, axis.to)).toFixed(1);
          for (const run of runs((row) => typeof at(row, entry.field) === 'number')) {
            svg.append(s('path', { class: 'area', 'data-series': entry.id, d: `M${xOf(run[0]).toFixed(1)} ${floor}L${trace(run, axis, entry.field)}L${xOf(run.at(-1)).toFixed(1)} ${floor}Z`, style: `${style};--opacity:${entry.opacity ?? 0.13}` }));
          }
        }
      }
      for (const entry of lines) {
        const axis = axisOf(entry);
        const style = `--color:${color(entry.color)}`;
        const drawn = runs((row) => typeof at(row, entry.field) === 'number');
        for (const run of drawn) svg.append(s('path', { class: `line${entry.dashed ? ' is-dashed' : ''}`, 'data-series': entry.id, d: `M${trace(run, axis, entry.field)}`, style }));
        const showDots = rows.length <= 20;
        drawn.flat().forEach((i) => {
          svg.append(s('circle', { class: `dot${showDots ? '' : ' is-quiet'}`, r: 4, cx: xOf(i), cy: yOf(axis, clamp(at(rows[i], entry.field), axis.from, axis.to)), 'data-x': xText[i], 'data-series': entry.id, style }));
        });
      }

      const placed = [];
      for (const annotation of model.annotations) {
        if (annotation.y !== undefined) {
          const axis = annotation.axis === 'right' ? right : left;
          if (!axis) continue;
          const y = yOf(axis, annotation.y);
          svg.append(s('g', { class: 'annotation', 'data-y': annotation.label }, s('line', { x1: margin.left, x2: margin.left + w, y1: y, y2: y }),
            s('text', { x: annotation.axis === 'right' ? margin.left + 6 : margin.left + w - 6, y: y - 6, 'text-anchor': annotation.axis === 'right' ? 'start' : 'end' }, annotation.label)));
        } else {
          const x = xOf(xText.indexOf(String(annotation.x)));
          const half = labelWidth(annotation.label) / 2;
          const centre = clamp(x, half + 2, total - half - 2);
          // A label that would collide with its neighbour drops one line.
          const level = placed.some((other) => other.level === 0 && Math.abs(other.centre - centre) < other.half + half + 8) ? 1 : 0;
          placed.push({ centre, half, level });
          svg.append(s('g', { class: 'annotation', 'data-y': annotation.label }, s('line', { x1: x, x2: x, y1: margin.top - 4 + level * 15, y2: margin.top + height }), s('text', { x: centre, y: margin.top - 10 + level * 15, 'text-anchor': 'middle' }, annotation.label)));
        }
      }

      const show = (i, clientX, clientY) => {
        hover = i;
        cursor.replaceChildren(bars.length
          ? s('rect', { x: xOf(i) - step / 2, y: margin.top, width: step, height, rx: 4 })
          : s('line', { x1: xOf(i), x2: xOf(i), y1: margin.top, y2: margin.top + height }));
        for (const dot of svg.querySelectorAll('.dot')) dot.classList.toggle('is-hover', dot.dataset.x === xText[i]);
        const box = svg.getBoundingClientRect();
        showTooltip(rowsForTooltip(i, visible), clientX ?? box.left + xOf(i), clientY ?? box.top + margin.top + height / 2);
      };
      const hide = () => {
        hover = null;
        cursor.replaceChildren();
        svg.querySelectorAll('.dot.is-hover').forEach((dot) => dot.classList.remove('is-hover'));
        hideTooltip();
      };
      svg.addEventListener('pointermove', (event) => {
        const x = event.clientX - svg.getBoundingClientRect().left;
        let nearest = 0;
        rows.forEach((_, i) => {
          if (Math.abs(xOf(i) - x) < Math.abs(xOf(nearest) - x)) nearest = i;
        });
        show(nearest, event.clientX, event.clientY);
      });
      svg.addEventListener('pointerleave', hide);
      svg.addEventListener('blur', hide);
      svg.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && hover !== null) hide();
        else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') show(clamp(hover === null ? 0 : hover + (event.key === 'ArrowRight' ? 1 : -1), 0, rows.length - 1));
        else return;
        event.preventDefault();
        event.stopPropagation();
      });
      plot.replaceChildren(svg);
    }

    function drawHorizontal(total, visible) {
      const axis = axisFor('left', visible);
      const names = Math.min(Math.max(...xShown.map(labelWidth)) + 14, total * 0.4);
      const slots = [...new Set(visible.map((entry) => entry.stack ?? entry.id))];
      const thickness = clamp(44 / slots.length - 2, 8, 20);
      const rowHeight = slots.length * (thickness + 2) + 14;
      const w = Math.max(60, total - names - 64);
      const bottom = axis.label ? 44 : 24;
      const height = rows.length * rowHeight;
      const xOf = (value) => names + ((clamp(value, axis.from, axis.to) - axis.from) / (axis.to - axis.from || 1)) * w;
      const svg = s('svg', { width: total, height: height + bottom, role: 'img', 'aria-label': `${model.title ?? 'Chart'}. Use the Data button for the values.` });
      axis.ticks.forEach((tick, i) => svg.append(s('line', { class: 'grid-line', x1: xOf(tick), x2: xOf(tick), y1: 0, y2: height }), s('text', { class: 'tick', x: xOf(tick), y: height + 17, 'text-anchor': 'middle' }, axis.text[i])));
      if (axis.label) svg.append(s('text', { class: 'axis-label', x: names + w / 2, y: height + 38, 'text-anchor': 'middle' }, axis.label));
      rows.forEach((row, i) => {
        const limit = Math.floor((names - 14) / 6.6);
        const name = xShown[i].length > limit ? `${xShown[i].slice(0, limit - 1)}…` : xShown[i];
        const line = s('g', {
          class: 'bar-row', onpointermove: (event) => showTooltip(rowsForTooltip(i, visible), event.clientX, event.clientY), onpointerleave: hideTooltip,
        }, s('rect', { class: 'hit', x: 0, y: i * rowHeight, width: total, height: rowHeight }), s('text', { class: 'category', x: names - 10, y: (i + 0.5) * rowHeight + 4, 'text-anchor': 'end' }, name));
        const sums = {};
        visible.forEach((entry) => {
          const value = at(row, entry.field);
          if (typeof value !== 'number') return;
          const slot = slots.indexOf(entry.stack ?? entry.id);
          const base = sums[slot] ?? 0;
          sums[slot] = base + value;
          const [a, b] = [xOf(base), xOf(base + value)];
          const y = i * rowHeight + 7 + slot * (thickness + 2);
          const size = Math.max(1, Math.abs(b - a) - (base ? 2 : 0));
          const r = Math.min(3.5, size);
          const foot = b > a ? b - size : b + size;
          const inner = b > a ? b - r : b + r;
          line.append(s('path', { class: 'bar', d: `M${foot} ${y}H${inner}Q${b} ${y} ${b} ${y + r}V${y + thickness - r}Q${b} ${y + thickness} ${inner} ${y + thickness}H${foot}Z`, 'data-x': xText[i], 'data-series': entry.id, style: `fill:${color(entry.color)};--opacity:${entry.opacity ?? 1}` }));
          if (slots.length === 1 && !entry.stack) line.append(s('text', { class: 'bar-value', 'data-x': xText[i], x: Math.max(a, b) + 7, y: y + thickness / 2 + 4 }, formatValue(value, entry.format)));
        });
        svg.append(line);
      });
      for (const annotation of model.annotations) {
        if (annotation.y === undefined) continue;
        svg.append(s('g', { class: 'annotation', 'data-y': annotation.label }, s('line', { x1: xOf(annotation.y), x2: xOf(annotation.y), y1: 0, y2: height }), s('text', { x: xOf(annotation.y) + 6, y: 11 }, annotation.label)));
      }
      plot.replaceChildren(svg);
    }

    const column = (field, label, format) => ({ field, label, format, type: 'text', align: format && format !== 'text' ? 'right' : 'left', wrap: false, hidden: false });
    return {
      draw,
      columns: () => [
        column(model.x, model.xLabel ?? model.x, model.xFormat),
        ...all.flatMap((entry) => [column(entry.field, entry.label, entry.format), ...(entry.band ?? []).filter((field) => !all.some((other) => other.field === field)).map((field) => column(field, `${entry.label} (${field})`, entry.format))]),
      ].filter((entry, i, list) => list.findIndex((other) => other.field === entry.field) === i),
    };
  }

  /* ------------------------------------------------------------------ pie */

  function createPie() {
    // Colors stick to the slice, whatever is filtered out later.
    const sorted = rows.map((row) => ({ label: String(at(row, model.label)), value: at(row, model.value) })).sort((a, b) => b.value - a.value);
    const kept = sorted.length > model.maxSlices ? sorted.slice(0, model.maxSlices - 1) : sorted;
    const folded = sorted.slice(kept.length);
    const slices = kept.map((slice, i) => ({ ...slice, id: slice.label, fill: color(i + 1), members: [slice.label] }));
    if (folded.length) slices.push({ id: '\u0000other', label: `Other (${folded.length})`, value: folded.reduce((sum, slice) => sum + slice.value, 0), fill: 'var(--ink-3)', members: folded.map((slice) => slice.label) });

    function draw(total) {
      const visible = slices.filter((slice) => !hidden.has(slice.id));
      const sum = visible.reduce((acc, slice) => acc + slice.value, 0) || 1;
      const share = (slice) => formatValue(slice.value / sum, 'ratio');
      renderLegend(slices.map((slice) => {
        const icon = s('svg', { class: 'swatch swatch-bar', viewBox: '0 0 14 14', 'aria-hidden': 'true' }, s('rect', { x: 1, y: 2, width: 12, height: 10, rx: 2 }));
        icon.style.setProperty('--color', slice.fill);
        return { id: slice.id, label: slice.label, swatch: icon, value: hidden.has(slice.id) ? '' : `${formatValue(slice.value, model.format)} · ${share(slice)}` };
      }));
      const beside = total >= 440;
      const size = Math.min(model.height, beside ? total - 280 : total);
      const c = size / 2;
      const outer = c - 6;
      const inner = model.donut ? outer * 0.62 : 0;
      const svg = s('svg', { width: size, height: size, role: 'img', 'aria-label': `${model.title ?? 'Pie chart'}. Values are listed in the legend.` });
      let angle = -Math.PI / 2;
      for (const slice of visible) {
        if (!slice.value) continue;
        const sweep = Math.min((slice.value / sum) * 2 * Math.PI, 2 * Math.PI - 1e-4);
        const end = angle + sweep;
        const point = (radius, theta) => `${(c + radius * Math.cos(theta)).toFixed(2)} ${(c + radius * Math.sin(theta)).toFixed(2)}`;
        const large = sweep > Math.PI ? 1 : 0;
        const d = inner
          ? `M${point(outer, angle)}A${outer} ${outer} 0 ${large} 1 ${point(outer, end)}L${point(inner, end)}A${inner} ${inner} 0 ${large} 0 ${point(inner, angle)}Z`
          : `M${c} ${c}L${point(outer, angle)}A${outer} ${outer} 0 ${large} 1 ${point(outer, end)}Z`;
        svg.append(s('path', {
          class: 'slice', d, style: `fill:${slice.fill}`, 'data-x': slice.members.find((member) => focused?.has(`x:${member}`)) ?? slice.members[0],
          onpointermove: (event) => showTooltip([h('div', { class: 'tooltip-title' }, slice.label), h('div', { class: 'tooltip-row' }, h('strong', {}, formatValue(slice.value, model.format)), h('span', {}, share(slice)))], event.clientX, event.clientY),
          onpointerleave: hideTooltip,
        }));
        angle = end;
      }
      if (model.donut) svg.append(s('text', { class: 'donut-total', x: c, y: c + 2 }, formatValue(visible.reduce((acc, slice) => acc + slice.value, 0), model.format)), s('text', { class: 'donut-label', x: c, y: c + 22 }, hidden.size ? 'selected' : 'total'));
      plot.replaceChildren(svg);
      graphic.classList.toggle('is-side', beside);
    }
    graphic.classList.add('pie');
    return {
      draw,
      columns: () => [
        { field: model.label, label: model.label, type: 'text', format: 'text', align: 'left', wrap: false, hidden: false },
        { field: model.value, label: model.value, type: 'text', format: model.format, align: 'right', wrap: false, hidden: false },
      ],
    };
  }

  observeWidth(el, (next) => {
    width = next;
    update();
  });
  view.resize = () => {
    width = el.clientWidth;
    update();
  };
  view.focus = (ids) => {
    focused = ids?.length ? new Set(ids) : null;
    update();
  };
  return view;
}
