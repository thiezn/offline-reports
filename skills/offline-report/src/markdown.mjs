import { escapeHtml } from './shared/highlight.mjs';

/**
 * Markdown in two stages: `parseBlocks` builds a tree with source lines, and
 * `renderInline` turns text into HTML. Raw HTML is always escaped: reports
 * routinely quote hostile payloads, and those must never become markup.
 */

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*(.*)$/;
const CONTAINER = /^:::\s*([a-z]+)\s*(.*)$/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const TABLE_RULE = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * @param {string[]} lines
 * @param {number} firstLine 1-based source line of lines[0]
 */
export function parseBlocks(lines, firstLine, diagnostics) {
  const nodes = [];
  let i = 0;
  const at = (index) => firstLine + index;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    if (/^\s*<!--/.test(line)) {
      const start = i;
      while (i < lines.length && !lines[i].includes('-->')) i++;
      if (i === lines.length) diagnostics.error('comment "<!--" is never closed', { line: at(start) });
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      const start = i++;
      const closing = new RegExp(`^ {0,3}\\${fence[2][0]}{${fence[2].length},}\\s*$`);
      const body = [];
      while (i < lines.length && !closing.test(lines[i])) body.push(lines[i++].replace(new RegExp(`^ {0,${fence[1].length}}`), ''));
      if (i === lines.length) diagnostics.error(`code fence "${fence[2]}${fence[3]}" is never closed`, { line: at(start) });
      i++;
      nodes.push({ type: 'fence', info: fence[3].trim(), text: body.join('\n'), line: at(start) });
      continue;
    }

    const container = CONTAINER.exec(line);
    if (container) {
      i = parseContainer(container, i);
      continue;
    }
    if (/^:::\s*$/.test(line)) {
      diagnostics.error('":::" closes a container that was never opened', { line: at(i) });
      i++;
      continue;
    }

    const heading = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (heading) {
      const attributes = /\s*\{([^{}]*)\}$/.exec(heading[2]);
      const node = { type: 'heading', depth: heading[1].length, text: heading[2], line: at(i) };
      if (attributes && /^\s*(#[\w.-]+|icon=[\w-]+)(\s+(#[\w.-]+|icon=[\w-]+))*\s*$/.test(attributes[1])) {
        node.text = heading[2].slice(0, attributes.index);
        node.id = /#([\w.-]+)/.exec(attributes[1])?.[1];
        node.icon = /icon=([\w-]+)/.exec(attributes[1])?.[1];
      }
      nodes.push(node);
      i++;
      continue;
    }

    if (/^ {0,3}([-*_])( *\1){2,}\s*$/.test(line)) {
      nodes.push({ type: 'rule', line: at(i) });
      i++;
      continue;
    }

    if (/^ {0,3}>/.test(line)) {
      const start = i;
      const inner = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) inner.push(lines[i++].replace(/^ {0,3}> ?/, ''));
      const callout = /^\[!([A-Za-z]+)\]\s*(.*)$/.exec(inner[0]);
      if (callout) {
        nodes.push({
          type: 'callout', kind: callout[1].toLowerCase(), title: callout[2],
          children: parseBlocks(inner.slice(1), at(start + 1), diagnostics), line: at(start),
        });
      } else nodes.push({ type: 'quote', children: parseBlocks(inner, at(start), diagnostics), line: at(start) });
      continue;
    }

    if (LIST_ITEM.test(line)) {
      i = parseList(i);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const header = splitRow(line);
      const rule = splitRow(lines[i + 1]);
      if (header.length === rule.length) {
        const node = {
          type: 'table', header, line: at(i), rows: [],
          align: rule.map((cell) => (cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left')),
        };
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const cells = splitRow(lines[i]);
          if (cells.length !== header.length) {
            diagnostics.error(`table row has ${cells.length} cells but the header has ${header.length} (escape "|" as "\\|")`, { line: at(i) });
          }
          node.rows.push(header.map((_, column) => cells[column] ?? ''));
          i++;
        }
        nodes.push(node);
        continue;
      }
    }

    const start = i;
    const text = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) text.push(lines[i++]);
    nodes.push({ type: 'paragraph', text: text.map((part) => part.replace(/^\s+/, '')).join('\n'), line: at(start) });
  }
  return nodes;

  function parseContainer([, name, rest], start) {
    const panels = [];
    let current = { title: '', lines: [], start: start + 1 };
    let depth = 0;
    let openFence = null;
    let index = start + 1;
    let closed = false;
    for (; index < lines.length; index++) {
      const line = lines[index];
      const fence = FENCE.exec(line);
      if (openFence) {
        if (fence && fence[2][0] === openFence[0] && fence[2].length >= openFence.length && !fence[3]) openFence = null;
      } else if (fence) openFence = fence[2];
      else if (/^:::\s*[a-z]/.test(line)) depth++;
      else if (/^:::\s*$/.test(line)) {
        if (depth === 0) {
          closed = true;
          break;
        }
        depth--;
      } else if (depth === 0 && /^==\s/.test(`${line} `)) {
        if (current.title || current.lines.some((l) => l.trim())) panels.push(current);
        current = { title: line.slice(2).trim(), lines: [], start: index + 1 };
        continue;
      }
      current.lines.push(line);
    }
    if (!closed) diagnostics.error(`":::${name}" is never closed with ":::"`, { line: at(start) });
    panels.push(current);
    const node = {
      type: 'container', name, line: at(start),
      panels: panels.map((panel) => ({ title: panel.title, children: parseBlocks(panel.lines, at(panel.start), diagnostics) })),
    };
    if (!['tabs', 'columns'].includes(name)) diagnostics.error(`unknown container ":::${name}"; use ":::tabs" or ":::columns"`, { line: at(start) });
    if (rest.trim()) diagnostics.error(`":::${name}" takes no options`, { line: at(start) });
    if (name === 'tabs' && node.panels.some((panel) => !panel.title)) {
      diagnostics.error('every panel in ":::tabs" starts with a "== Title" line', { line: at(start) });
    }
    nodes.push(node);
    return index + 1;
  }

  function parseList(start) {
    const first = LIST_ITEM.exec(lines[start]);
    const ordered = /\d/.test(first[2]);
    const marker = first[2].slice(-1);
    const list = { type: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [], loose: false, line: at(start) };
    let index = start;
    while (index < lines.length) {
      const match = LIST_ITEM.exec(lines[index]);
      if (!match || /\d/.test(match[2]) !== ordered || match[2].slice(-1) !== marker) break;
      const indent = match[1].length + match[2].length + Math.min(match[3].length || 1, 4);
      const itemStart = index;
      const body = [match[4]];
      index++;
      let blank = false;
      while (index < lines.length) {
        const line = lines[index];
        if (!line.trim()) {
          // A blank line only continues the item when indented content follows.
          const next = lines.slice(index).find((candidate) => candidate.trim());
          if (!next || !(indentOf(next) >= indent)) break;
          blank = true;
          body.push('');
        } else if (indentOf(line) >= indent) body.push(line.slice(indent));
        else if (!blank && !startsBlock(line) && !LIST_ITEM.test(line)) body.push(line.trim());
        else break;
        index++;
      }
      const item = { line: at(itemStart) };
      const task = /^\[([ xX])\]\s+/.exec(body[0]);
      if (task) {
        item.checked = task[1] !== ' ';
        body[0] = body[0].slice(task[0].length);
      }
      if (blank) list.loose = true;
      item.children = parseBlocks(body, at(itemStart), diagnostics);
      list.items.push(item);
      const afterBlank = lines[index] !== undefined && !lines[index].trim();
      if (afterBlank) {
        let next = index;
        while (next < lines.length && !lines[next].trim()) next++;
        const sibling = next < lines.length && LIST_ITEM.exec(lines[next]);
        if (!sibling || /\d/.test(sibling[2]) !== ordered || sibling[2].slice(-1) !== marker) break;
        list.loose = true;
        index = next;
      }
    }
    nodes.push(list);
    return index;
  }
}

const indentOf = (line) => /^ */.exec(line)[0].length;
const startsBlock = (line) =>
  /^ {0,3}(#{1,6}\s|>|(`{3,}|~{3,})|([-*_])( *\3){2,}\s*$)/.test(line) || /^:::/.test(line) || /^==\s/.test(line) ||
  /^ {0,3}([-*+]|1[.)])\s+\S/.test(line);

function splitRow(line) {
  const cells = [''];
  const text = line.trim().replace(/^\|/, '');
  let code = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '|') {
      cells[cells.length - 1] += '|';
      i++;
    } else if (text.startsWith('{{', i) && text.includes('}}', i)) {
      const end = text.indexOf('}}', i) + 2;
      cells[cells.length - 1] += text.slice(i, end);
      i = end - 1;
    } else if (text[i] === '|' && !code) {
      if (i < text.length - 1) cells.push('');
    } else {
      if (text[i] === '`') code = !code && text.indexOf('`', i + 1) > 0;
      cells[cells.length - 1] += text[i];
    }
  }
  return cells.map((cell) => cell.trim());
}

/* ------------------------------------------------------------------ inline */

const PUNCTUATION = /[!-/:-@[-`{-~\u00a1-\u00bf\u2010-\u2027\u2030-\u205e]/;

/**
 * @param {object} hooks
 * @param {(target: string) => string|null} hooks.link  href for a link, or null to reject it
 * @param {(src: string, alt: string) => string|null} hooks.image   data URI for an image, or null
 * @param {(expression: string) => string} hooks.expression  text for a {{ }} expression
 */
export function renderInline(source, hooks) {
  const parts = []; // strings of HTML, or { delimiter } objects resolved by `emphasis`
  let plain = '';
  const flush = () => {
    if (plain) parts.push(escapeHtml(plain));
    plain = '';
  };
  const push = (html) => {
    flush();
    parts.push(html);
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const rest = source.slice(i);
    let match;

    if (ch === '\\' && i + 1 < source.length) {
      if (source[i + 1] === '\n') push('<br>');
      else plain += /[!-/:-@[-`{-~]/.test(source[i + 1]) ? source[i + 1] : `\\${source[i + 1]}`;
      i += 2;
    } else if (ch === '`' && (match = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest))) {
      const code = match[2].replace(/\n/g, ' ');
      push(`<code>${escapeHtml(/^ .*[^ ].* $/.test(code) ? code.slice(1, -1) : code)}</code>`);
      i += match[0].length;
    } else if (ch === '{' && (match = /^\{\{\s*([^{}]+?)\s*\}\}/.exec(rest))) {
      plain += hooks.expression(match[1]);
      i += match[0].length;
    } else if (ch === '!' && rest[1] === '[' && (match = linkAt(source, i + 1))) {
      const src = hooks.image(match.target, match.label);
      if (src) push(`<img src="${escapeHtml(src)}" alt="${escapeHtml(match.label)}"${match.title ? ` title="${escapeHtml(match.title)}"` : ''}>`);
      i = match.end;
    } else if (ch === '[' && (match = linkAt(source, i))) {
      const href = hooks.link(match.target);
      const label = renderInline(match.label, hooks);
      push(href === null ? label : anchor(href, label, match.title));
      i = match.end;
    } else if (ch === '<' && (match = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/.exec(rest))) {
      push(anchor(match[1], escapeHtml(match[1].replace(/^mailto:/, ''))));
      i += match[0].length;
    } else if (ch === 'h' && !/\w/.test(source[i - 1] ?? '') && (match = /^https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}*_]/.exec(rest))) {
      push(anchor(match[0], escapeHtml(match[0])));
      i += match[0].length;
    } else if (ch === '*' || ch === '_' || (ch === '~' && rest[1] === '~')) {
      const run = new RegExp(`^\\${ch}+`).exec(rest)[0];
      const before = source[i - 1] ?? ' ';
      const after = source[i + run.length] ?? ' ';
      const leftFlanking = !/\s/.test(after) && (!PUNCTUATION.test(after) || /\s/.test(before) || PUNCTUATION.test(before));
      const rightFlanking = !/\s/.test(before) && (!PUNCTUATION.test(before) || /\s/.test(after) || PUNCTUATION.test(after));
      flush();
      parts.push({
        ch, count: run.length, original: run.length,
        open: leftFlanking && (ch !== '_' || !rightFlanking || PUNCTUATION.test(before)),
        close: rightFlanking && (ch !== '_' || !leftFlanking || PUNCTUATION.test(after)),
      });
      i += run.length;
    } else if (ch === '\n') {
      if (/ {2,}$/.test(plain)) {
        plain = plain.trimEnd();
        push('<br>');
      } else plain += '\n';
      i++;
    } else {
      plain += ch;
      i++;
    }
  }
  flush();
  return emphasis(parts);
}

function anchor(href, label, title) {
  const attributes = title ? ` title="${escapeHtml(title)}"` : '';
  if (href.startsWith('ref:')) return `<button type="button" class="payload-link" data-payload="${escapeHtml(href.slice(4))}"${attributes}>${label}</button>`;
  const external = /^https?:/.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
  return `<a href="${escapeHtml(href)}"${attributes}${external}>${label}</a>`;
}

function linkAt(source, start) {
  let depth = 0;
  let end = -1;
  for (let i = start; i < source.length; i++) {
    if (source[i] === '\\') i++;
    else if (source[i] === '[') depth++;
    else if (source[i] === ']' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const target = /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))*))(?:\s+"([^"]*)")?\s*\)/.exec(source.slice(end + 1));
  if (!target) return null;
  return { label: source.slice(start + 1, end), target: target[1] ?? target[2], title: target[3], end: end + 1 + target[0].length };
}

/** Pairs delimiter runs, innermost first, following the CommonMark rules. */
function emphasis(parts) {
  for (let closer = 0; closer < parts.length; closer++) {
    const close = parts[closer];
    if (typeof close === 'string' || !close.close) continue;
    while (close.count > 0) {
      let opener = closer - 1;
      for (; opener >= 0; opener--) {
        const open = parts[opener];
        if (typeof open === 'string' || open.ch !== close.ch || !open.open || open.count === 0) continue;
        const oddMatch = (open.close || close.open) && (open.original + close.original) % 3 === 0 &&
          (open.original % 3 !== 0 || close.original % 3 !== 0);
        if (!oddMatch) break;
      }
      if (opener < 0) break;
      const open = parts[opener];
      const width = Math.min(open.count, close.count) >= 2 ? 2 : 1;
      if (close.ch === '~' && width < 2) break;
      const tag = close.ch === '~' ? 'del' : width === 2 ? 'strong' : 'em';
      const inner = parts.slice(opener + 1, closer).map(literal).join('');
      open.count -= width;
      close.count -= width;
      parts.splice(opener + 1, closer - opener - 1, `<${tag}>${inner}</${tag}>`);
      closer = opener + 2;
    }
  }
  return parts.map(literal).join('');
}
const literal = (part) => (typeof part === 'string' ? part : part.ch.repeat(part.count));

/** Text content of rendered inline HTML, for navigation labels and search. */
export const htmlToText = (html) =>
  html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

export function slugify(text) {
  const slug = text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return /^[\p{L}]/u.test(slug) ? slug : `section-${slug}`.replace(/-$/, '');
}
