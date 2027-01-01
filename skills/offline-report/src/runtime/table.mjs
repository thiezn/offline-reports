import { formatValue } from '../shared/format.mjs';
import { walkPath } from '../shared/pointer.mjs';
import { clamp, h, iconSvg, statusMark } from './dom.mjs';
import { payloadViewer, readSource } from './payloads.mjs';

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const NUMERIC_TEXT = /^[-+~<>≈]?\s*[$€£]?\d[\d,]*(\.\d+)?\s*%?$/;
const PAGE_SIZES = [10, 25, 50, 100];

/** Markdown cells arrive as {text, html}; everything else is a plain value. */
const isRich = (value) => value !== null && typeof value === 'object' && typeof value.html === 'string' && typeof value.text === 'string';

function sortKey(value) {
  const plain = isRich(value) ? value.text : value;
  if (typeof plain === 'string' && NUMERIC_TEXT.test(plain.trim())) return Number(plain.replace(/[^\d.-]/g, ''));
  return plain;
}

/** Empty cells sort last in both directions. */
function compareBy(read, direction) {
  return (a, b) => {
    const [x, y] = [sortKey(read(a)), sortKey(read(b))];
    const [noX, noY] = [x, y].map((value) => value === null || value === undefined || value === '');
    if (noX || noY) return noX - noY;
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(typeof x === 'object' ? JSON.stringify(x) : x, typeof y === 'object' ? JSON.stringify(y) : y);
    return direction === 'desc' ? -order : order;
  };
}

export function createTable(model) {
  const columns = model.columns.map((column) => {
    const path = column.field.split('.');
    return { ...column, visible: !column.hidden, read: (row) => walkPath(row, path) };
  });
  const rows = (model.rows ?? readSource(model.source)).map((data, index) => ({ data, index, text: new Map() }));
  for (const column of columns) {
    if (column.type === 'bar') column.max ??= Math.max(0, ...rows.map((row) => column.read(row.data) ?? 0));
  }
  const state = { query: '', sort: model.sort ?? null, offset: 0, size: model.pageSize, open: new Set(), focus: new Set() };
  let matches = rows;

  const display = (row, column) => {
    if (!row.text.has(column)) {
      const value = column.read(row.data);
      row.text.set(column, isRich(value) ? value.text : formatValue(value, column.format));
    }
    return row.text.get(column);
  };
  const visible = () => columns.filter((column) => column.visible);
  const terms = () => state.query.toLowerCase().split(/\s+/).filter(Boolean);

  /** Every term has to occur in some visible column, as shown or as stored. */
  function search() {
    const needles = terms();
    const shown = visible();
    matches = !needles.length ? [...rows] : rows.filter((row) => {
      const haystack = shown.map((column) => {
        const raw = column.read(row.data);
        const text = display(row, column);
        return typeof raw === 'number' ? `${text}\u0000${raw}` : text;
      }).join('\u0000').toLowerCase();
      return needles.every((needle) => haystack.includes(needle));
    });
    if (state.sort) {
      const column = columns.find((candidate) => candidate.field === state.sort.field);
      const order = compareBy((row) => column.read(row.data), state.sort.dir);
      matches.sort((a, b) => order(a, b) || a.index - b.index);
    }
  }

  const input = h('input', {
    type: 'search', placeholder: 'Search', 'aria-label': 'Search visible columns; separate terms with spaces', autocomplete: 'off', spellcheck: 'false',
    oninput: () => {
      state.query = input.value;
      state.offset = 0;
      refresh();
    },
  });
  const count = h('span', { class: 'table-count', role: 'status' });
  const head = h('thead');
  const body = h('tbody');
  const scroller = h('div', { class: 'table-scroll', tabindex: 0, role: 'region', 'aria-label': 'Table' }, h('table', {}, head, body));
  const pages = h('div', { class: 'table-pages' });
  const sizes = [...new Set([model.pageSize, ...PAGE_SIZES])].sort((a, b) => a - b);
  const size = h('select', {
    'aria-label': 'Rows per page',
    onchange: () => {
      state.size = Number(size.value);
      state.offset = Math.floor(state.offset / state.size) * state.size;
      refresh();
    },
  }, sizes.map((value) => h('option', { value, selected: value === model.pageSize }, `${value} rows`)));

  const el = h('div', { class: 'table' },
    h('div', { class: 'table-tools' }, h('label', { class: 'search' }, iconSvg('ui-search'), input), count, h('span', { class: 'spacer' }), columnMenu(),
      h('button', { type: 'button', class: 'button', onclick: exportCsv, title: 'Download the filtered rows and visible columns' }, iconSvg('ui-download'), 'CSV')),
    scroller, h('div', { class: 'table-foot' }, size, pages));

  function columnMenu() {
    const boxes = columns.map((column) => h('input', {
      type: 'checkbox', checked: column.visible,
      onchange: (event) => {
        column.visible = event.target.checked;
        syncBoxes();
        refresh();
      },
    }));
    // The last visible column cannot be hidden.
    const syncBoxes = () => boxes.forEach((box, i) => {
      box.checked = columns[i].visible;
      box.disabled = columns[i].visible && visible().length === 1;
    });
    syncBoxes();
    const menu = h('details', { class: 'menu' }, h('summary', { class: 'button' }, iconSvg('ui-columns'), 'Columns'), h('div', { class: 'menu-body' },
      columns.map((column, i) => h('label', {}, boxes[i], column.label)),
      h('button', {
        type: 'button', class: 'button', onclick: () => {
          columns.forEach((column) => (column.visible = true));
          syncBoxes();
          refresh();
        },
      }, 'Show all')));
    menu.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      menu.open = false;
      menu.firstChild.focus();
    });
    document.addEventListener('pointerdown', (event) => {
      if (!menu.contains(event.target)) menu.open = false;
    });
    return menu;
  }

  function cycleSort(column) {
    const current = state.sort?.field === column.field ? state.sort.dir : null;
    state.sort = current === null ? { field: column.field, dir: 'asc' } : current === 'asc' ? { field: column.field, dir: 'desc' } : null;
    state.offset = 0;
    refresh();
  }

  function renderHead() {
    const focused = head.contains(document.activeElement) ? document.activeElement.dataset.field : null;
    head.replaceChildren(h('tr', {}, model.details && h('th', { class: 'cell-toggle' }, h('span', { class: 'offscreen' }, 'Details')), visible().map((column) => {
      const direction = state.sort?.field === column.field ? state.sort.dir : null;
      const button = h('button', { type: 'button', 'data-field': column.field, onclick: () => cycleSort(column) }, h('span', {}, column.label), iconSvg('ui-chevron'));
      return h('th', {
        scope: 'col', 'data-align': column.align, 'aria-sort': direction ? (direction === 'asc' ? 'ascending' : 'descending') : 'none',
        style: column.width ? `width:${column.width}px;min-width:${column.width}px` : undefined,
      }, button);
    })));
    if (focused) [...head.querySelectorAll('button')].find((button) => button.dataset.field === focused)?.focus();
  }

  /** Text with every search term wrapped in <mark>. */
  function marked(text) {
    const needles = terms();
    if (!needles.length) return text;
    const pattern = new RegExp(`(${needles.map((needle) => needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    return text.split(pattern).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
  }

  function renderCell(row, column) {
    const value = column.read(row.data);
    const text = display(row, column);
    const empty = value === null || value === undefined || value === '';
    let content;
    if (isRich(value)) content = h('span', { html: value.html });
    else if (empty) content = h('span', { class: 'empty' }, text);
    else if (column.type === 'code') content = h('code', {}, marked(text));
    else if (column.type === 'badge') {
      const status = column.statuses?.[String(value)];
      content = h('span', { class: 'badge', 'data-status': status }, statusMark(status), h('span', {}, marked(text)));
    } else if (column.type === 'bar') {
      const bar = h('span', { class: 'cell-bar' }, h('span'));
      bar.firstChild.style.width = `${column.max ? clamp((value / column.max) * 100, 0, 100) : 0}%`;
      content = h('span', { class: 'cell-with-bar' }, h('span', { class: 'cell-number' }, marked(text)), bar);
    } else content = marked(text);
    return h('td', { 'data-align': column.align, class: column.wrap ? 'is-wrapped' : undefined, title: !column.wrap && text.length > 40 ? text : undefined }, content);
  }

  function renderRows() {
    const pageRows = matches.slice(state.offset, state.offset + state.size);
    const span = visible().length + (model.details ? 1 : 0);
    const elements = pageRows.flatMap((row) => {
      const details = model.details?.[row.index] ?? [];
      const isOpen = state.open.has(row.index);
      const toggle = () => {
        if (!state.open.delete(row.index)) state.open.add(row.index);
        renderRows();
        body.querySelector(`[data-row="${row.index}"] button`)?.focus();
      };
      const key = model.rowKey && String(walkPath(row.data, model.rowKey.split('.')));
      const main = h('tr', {
        'data-row': row.index, class: [details.length && 'is-expandable', state.focus.has(key) && 'is-focus', state.focus.size && !state.focus.has(key) && 'is-dim'].filter(Boolean).join(' ') || undefined,
        onclick: details.length ? (event) => {
          if (!event.target.closest('a, button') && !String(getSelection())) toggle();
        } : undefined,
      }, model.details && h('td', { class: 'cell-toggle' }, details.length > 0 && h('button', {
        type: 'button', class: 'icon-button', 'aria-expanded': isOpen, 'aria-label': isOpen ? 'Hide details' : 'Show details', onclick: toggle,
      }, iconSvg('ui-chevron'))), visible().map((column) => renderCell(row, column)));
      return isOpen && details.length ? [main, h('tr', { class: 'row-detail' }, h('td', { colspan: span }, payloadViewer(details, row.data)))] : [main];
    });
    if (!elements.length) {
      elements.push(h('tr', { class: 'row-empty' }, h('td', { colspan: span }, state.query ? `No rows match “${state.query}” in the visible columns.` : 'No rows.')));
    }
    body.replaceChildren(...elements);
  }

  function renderPages() {
    const go = (offset) => () => {
      state.offset = Math.max(0, offset);
      refresh();
    };
    const end = Math.min(matches.length, state.offset + state.size);
    pages.replaceChildren(
      h('span', {}, `${matches.length ? state.offset + 1 : 0}–${end} of ${matches.length}`),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Previous page', disabled: state.offset === 0, onclick: go(state.offset - state.size) }, iconSvg('ui-prev')),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Next page', disabled: end >= matches.length, onclick: go(state.offset + state.size) }, iconSvg('ui-next')),
    );
    count.textContent = state.query ? `${matches.length} of ${rows.length} rows` : `${rows.length} row${rows.length === 1 ? '' : 's'}`;
  }

  function refresh() {
    search();
    if (state.offset >= matches.length) state.offset = 0;
    renderHead();
    renderRows();
    renderPages();
  }

  function exportCsv() {
    const shown = visible();
    const quote = (value) => {
      const text = value === null || value === undefined ? '' : isRich(value) ? value.text : typeof value === 'object' ? JSON.stringify(value) : String(value);
      // Spreadsheets run cells that start like a formula; quoted payloads must stay inert.
      const inert = typeof value !== 'number' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      return /[",\r\n]/.test(inert) ? `"${inert.replace(/"/g, '""')}"` : inert;
    };
    const csv = [shown.map((column) => quote(column.label)), ...matches.map((row) => shown.map((column) => quote(column.read(row.data))))].map((line) => line.join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv' }));
    h('a', { href: url, download: `${model.name ?? 'table'}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  refresh();
  return {
    el,
    focus(ids) {
      state.focus = new Set(ids ?? []);
      if (state.focus.size) {
        state.query = input.value = '';
        search();
        const at = matches.findIndex((row) => state.focus.has(String(walkPath(row.data, model.rowKey.split('.')))));
        // Start just above the first highlighted row, so that a group stays on one page.
        if (at >= 0) state.offset = clamp(at - 1, 0, Math.max(0, matches.length - state.size));
      }
      refresh();
    },
  };
}
