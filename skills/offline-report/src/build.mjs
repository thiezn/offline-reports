import { createHash } from 'node:crypto';
import path from 'node:path';
import { bundleScript, bundleStyles } from './bundle.mjs';
import { BlockContext } from './compile/context.mjs';
import { COMPILERS, compilePlaythrough } from './compile/index.mjs';
import { Datasets, parseAttributes, readReportFile } from './datasets.mjs';
import { Diagnostics, suggest } from './diagnostics.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { JsonSyntaxError, lineAt, locate, parseJsonWithPositions } from './json-source.mjs';
import { htmlToText, parseBlocks, renderInline, slugify } from './markdown.mjs';
import { renderPage } from './page.mjs';
import { BLOCK_SCHEMAS, FRONTMATTER_SCHEMA } from './schema/blocks.mjs';
import { validate } from './schema/validator.mjs';
import { escapeHtml, highlightLines, languageName } from './shared/highlight.mjs';
import { NODE_KINDS } from './shared/icons.mjs';
import { resolveTheme, themeCss } from './theme.mjs';

const CALLOUTS = { note: 'info', tip: 'success', important: 'info', warning: 'warning', caution: 'danger' };
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml' };
// Images quickly outweigh everything else in the file: the page itself is about 160 KB.
const LARGE_IMAGE = 300 * 1024;
const LARGE_IMAGES = 1024 * 1024;
const kilobytes = (bytes) => `${Math.ceil(bytes / 1024)} KB`;
const BLOCK_TYPES = Object.keys(BLOCK_SCHEMAS);

/**
 * Compiles report source to a single HTML document.
 *
 * @param {string} source Markdown
 * @param {{ file?: string, rootDir?: string }} options `file` locates relative paths; `rootDir` bounds them
 * @returns {{ html: string|null, diagnostics: Diagnostics, sources?: { src: string, text: string }[], imageBytes?: number }}
 *   html is null when there are errors; sources are the data files that the HTML embeds;
 *   imageBytes is what the images add to it
 */
export function buildReport(source, { file = 'report.md', rootDir } = {}) {
  const diagnostics = new Diagnostics(file);
  const baseDir = path.dirname(path.resolve(file));
  const files = { baseDir, rootDir: path.resolve(rootDir ?? baseDir) };

  const { data: meta, lineOf, lines, bodyStart } = parseFrontmatter(source, diagnostics);
  for (const problem of validate(FRONTMATTER_SCHEMA, meta)) {
    const key = problem.path.split('/')[1];
    diagnostics.error(problem.message, { line: lineOf[key] ?? 1, block: 'front matter', path: problem.path || undefined });
  }
  const nodes = parseBlocks(lines.slice(bodyStart), bodyStart + 1, diagnostics);

  const report = new Report({ diagnostics, files });
  report.collect(nodes);
  report.compile();
  const chapters = report.render(nodes, meta.title ?? 'Report');
  report.checkLinks();
  report.checkImages();

  let theme;
  try {
    const custom = typeof meta.theme === 'string' && meta.theme.endsWith('.json');
    theme = resolveTheme(custom ? JSON.parse(readReportFile(meta.theme, files)) : meta.theme, /^#[\da-f]{6}$/i.test(meta.accent ?? '') ? meta.accent : undefined);
  } catch (error) {
    diagnostics.error(error.message, { line: lineOf.theme ?? 1, block: 'front matter' });
  }
  if (diagnostics.errors.length) return { html: null, diagnostics };

  const script = bundleScript();
  const html = renderPage({
    meta, chapters, script, styles: `${themeCss(theme)}\n${bundleStyles()}`,
    scriptHash: createHash('sha256').update(script).digest('base64'),
    data: { datasets: report.embeddedDatasets(), blocks: report.models(), links: report.linkedPayloads },
  });
  return { html, diagnostics, sources: report.embeddedSources(), imageBytes: report.imageBytes };
}

class Report {
  constructor({ diagnostics, files }) {
    this.diagnostics = diagnostics;
    this.files = files;
    this.datasets = new Datasets(files, diagnostics);
    this.embedded = new Set();
    this.blocks = []; // parsed block fences, in document order
    this.compiled = new Map(); // id -> { type, spec, model, targets, staged }
    this.anchors = new Set();
    this.links = [];
    this.linkedPayloads = {};
    this.tableCount = 0;
    this.imageBytes = 0;
  }

  /* ---------------------------------------------------------- collection */

  collect(nodes) {
    for (const node of nodes) {
      if (node.type === 'fence') this.collectFence(node);
      for (const child of node.panels ?? node.items ?? []) this.collect(child.children);
      if (node.children) this.collect(node.children);
    }
  }

  collectFence(node) {
    const word = node.info.split(/\s/)[0];
    if (word === 'dataset') this.datasets.add(node);
    else if (word.startsWith('block:')) this.parseBlock(node, word.slice(6));
    else if (word === 'block' || /^(dataset|block)/.test(word)) {
      this.diagnostics.error(`unknown fence "${word}"; use "dataset" or "block:<type>" with a type of ${BLOCK_TYPES.join(', ')}`, { line: node.line });
    }
  }

  parseBlock(node, type) {
    const { diagnostics } = this;
    if (!BLOCK_SCHEMAS[type]) {
      diagnostics.error(`unknown block type "${type}".${suggest(type, BLOCK_TYPES)}`, { line: node.line });
      return;
    }
    const { leftovers, attributes } = parseAttributes(node.info.slice(`block:${type}`.length));
    if (leftovers || Object.keys(attributes).length) diagnostics.error('a block fence takes no attributes; put them in the JSON body', { line: node.line });
    let parsed;
    try {
      parsed = parseJsonWithPositions(node.text);
    } catch (error) {
      if (!(error instanceof JsonSyntaxError)) throw error;
      diagnostics.error(`invalid JSON: ${error.message}`, { line: node.line + 1 + lineAt(node.text, error.offset), block: type });
      return;
    }
    const { value: spec, positions } = parsed;
    const problems = validate(BLOCK_SCHEMAS[type], spec);
    const id = typeof spec?.id === 'string' ? spec.id : undefined;
    for (const problem of problems) {
      diagnostics.error(problem.message, {
        line: node.line + 1 + lineAt(node.text, locate(positions, problem.path)), block: id ?? type, path: problem.path || undefined,
      });
    }
    if (id && this.blocks.some((block) => block.id === id)) diagnostics.error(`block id "${id}" is used twice`, { line: node.line });
    node.block = { id, type, spec, positions, node, valid: problems.length === 0 };
    this.blocks.push(node.block);
    if (id) this.anchors.add(id);
  }

  /* --------------------------------------------------------- compilation */

  compile() {
    const ordered = [...this.blocks.filter((b) => b.type !== 'playthrough'), ...this.blocks.filter((b) => b.type === 'playthrough')];
    for (const block of ordered) {
      if (!block.valid) {
        // Keep the id known, so that references to it are not reported as well.
        if (block.id) this.compiled.set(block.id, { type: block.type, targets: { expand: () => [], names: () => [] }, model: null, invalid: true });
        continue;
      }
      const ctx = new BlockContext({
        id: block.id, type: block.type, line: block.node.line, text: block.node.text, positions: block.positions,
        datasets: this.datasets, diagnostics: this.diagnostics, embed: (id) => this.embedded.add(id),
        renderMarkdown: (text, where) => this.renderFragment(text, where),
        stateChanges: (id) => this.blocks.filter((b) => b.valid && b.type === 'playthrough').map((b) => b.spec.steps.map((step) => step.set?.[id])),
      });
      block.captionHtml = ctx.markdown(block.spec.description, '/description');
      const result = block.type === 'playthrough' ? compilePlaythrough(block.spec, ctx, this.compiled) : COMPILERS[block.type](block.spec, ctx);
      this.compiled.set(block.id, { ...result, type: block.type, title: block.spec.title });
    }
    for (const block of this.blocks) {
      if (block.valid && block.spec.hidden && !this.compiled.get(block.id).staged) {
        this.diagnostics.warn('this block is hidden and no playthrough stages it, so readers will never see it', { line: block.node.line, block: block.id });
      }
    }
  }

  models() {
    const models = {};
    for (const [id, { type, model, title }] of this.compiled) models[id] = { kind: type, title, ...model };
    return models;
  }

  embeddedDatasets() {
    for (const dataset of this.datasets.byId.values()) {
      if (!this.datasets.used.has(dataset.id)) this.diagnostics.warn('this dataset is never used and was left out of the report', { line: dataset.line, block: dataset.id });
    }
    return Object.fromEntries([...this.datasets.byId.values()].filter(({ id }) => this.embedded.has(id)).map(({ id, value }) => [id, value]));
  }

  embeddedSources() {
    const sources = [...this.datasets.byId.values()].filter(({ id, source }) => source && this.embedded.has(id)).map(({ source }) => source);
    return [...new Map(sources.map((source) => [source.src, source])).values()];
  }

  /* ----------------------------------------------------------- rendering */

  /** Splits the document into chapters at level-one headings. */
  render(nodes, title) {
    const chapters = [];
    const open = (node) => {
      const chapter = { title: node?.text ?? title, node, children: [] };
      chapters.push(chapter);
      return chapter;
    };
    for (const node of nodes) {
      if (node.type === 'heading' && node.depth === 1) open(node);
      else {
        if (!chapters.length && node.type === 'fence' && node.info.startsWith('dataset')) continue;
        (chapters.at(-1) ?? open(null)).children.push(node);
      }
    }
    if (!chapters.length) this.diagnostics.error('the report has no content', { line: 1 });
    return chapters.map(({ title: text, node, children }) => {
      const where = { line: node?.line ?? 1 };
      const titleHtml = this.inline(text, where);
      const id = this.anchor(node?.id, node ? htmlToText(titleHtml) : 'overview', where);
      if (node?.icon && !NODE_KINDS.includes(node.icon)) this.diagnostics.error(`unknown icon "${node.icon}".${suggest(node.icon, NODE_KINDS)}`, where);
      const sections = [];
      const html = this.renderNodes(children, sections);
      return { id, title: node ? htmlToText(titleHtml) : 'Overview', titleHtml: node ? titleHtml : 'Overview', icon: node?.icon ?? 'document', sections, html };
    });
  }

  anchor(explicit, text, where) {
    if (explicit) {
      if (this.anchors.has(explicit)) this.diagnostics.error(`id "${explicit}" is used twice`, where);
      this.anchors.add(explicit);
      return explicit;
    }
    const base = slugify(text);
    let id = base;
    for (let n = 2; this.anchors.has(id); n++) id = `${base}-${n}`;
    this.anchors.add(id);
    return id;
  }

  renderNodes(nodes, sections) {
    return nodes.map((node) => this.renderNode(node, sections)).filter(Boolean).join('\n');
  }

  renderNode(node, sections) {
    const where = { line: node.line };
    switch (node.type) {
      case 'paragraph': {
        const html = this.inline(node.text, where);
        return /^<img [^>]*>$/.test(html) ? this.renderFigure(html) : `<p>${html}</p>`;
      }
      case 'rule': return '<hr>';
      case 'heading': {
        const html = this.inline(node.text, where);
        const id = this.anchor(node.id, htmlToText(html), where);
        if (node.depth === 2 && sections) sections.push({ id, title: htmlToText(html) });
        return `<h${node.depth} id="${escapeHtml(id)}">${html}</h${node.depth}>`;
      }
      case 'quote': return `<blockquote>${this.renderNodes(node.children)}</blockquote>`;
      case 'callout': {
        if (!CALLOUTS[node.kind]) this.diagnostics.error(`unknown callout "${node.kind}".${suggest(node.kind, Object.keys(CALLOUTS))}`, where);
        const label = node.kind[0].toUpperCase() + node.kind.slice(1);
        return `<aside class="callout" data-status="${CALLOUTS[node.kind]}"><p class="callout-title">${node.title ? this.inline(node.title, where) : label}</p>${this.renderNodes(node.children)}</aside>`;
      }
      case 'list': {
        const tag = node.ordered ? 'ol' : 'ul';
        const items = node.items.map((item) => {
          const [first, ...others] = item.children;
          const body = !node.loose && first?.type === 'paragraph'
            ? [this.inline(first.text, { line: first.line }), this.renderNodes(others)].filter(Boolean).join('\n')
            : this.renderNodes(item.children);
          if (item.checked === undefined) return `<li>${body}</li>`;
          return `<li class="task"><input type="checkbox" disabled${item.checked ? ' checked' : ''} aria-label="${item.checked ? 'Done' : 'Open'}"><div>${body}</div></li>`;
        });
        return `<${tag}${node.start !== 1 ? ` start="${node.start}"` : ''}>${items.join('')}</${tag}>`;
      }
      case 'table': return this.renderMarkdownTable(node);
      case 'container': return this.renderContainer(node, sections);
      case 'fence': return this.renderFence(node);
      default: throw new Error(`no renderer for node type "${node.type}"`);
    }
  }

  /** An image in a paragraph of its own: it can be enlarged, and its title becomes the caption. */
  renderFigure(img) {
    const [, caption] = / title="([^"]*)"/.exec(img) ?? [];
    return `<figure class="image"><button type="button" class="image-zoom" title="Enlarge">${img.replace(/ title="[^"]*"/, '')}</button>${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
  }

  renderContainer(node, sections) {
    if (node.name === 'columns') {
      const panels = node.panels.map((panel) => {
        const title = panel.title ? `<p class="column-title">${this.inline(panel.title, { line: node.line })}</p>` : '';
        return `<div class="column">${title}${this.renderNodes(panel.children, sections)}</div>`;
      });
      return `<div class="columns" style="--columns:${node.panels.length}">${panels.join('')}</div>`;
    }
    const id = this.anchor(undefined, 'tabs', { line: node.line });
    const tabs = node.panels.map((panel, i) =>
      `<button type="button" role="tab" id="${id}-tab-${i}" aria-controls="${id}-panel-${i}" aria-selected="${i === 0}"${i ? ' tabindex="-1"' : ''}>${this.inline(panel.title, { line: node.line })}</button>`);
    const panels = node.panels.map((panel, i) =>
      `<div role="tabpanel" id="${id}-panel-${i}" aria-labelledby="${id}-tab-${i}"${i ? ' hidden' : ''}><p class="tab-print-title">${this.inline(panel.title, { line: node.line })}</p>${this.renderNodes(panel.children)}</div>`);
    return `<div class="tabs" id="${id}"><div class="tablist" role="tablist">${tabs.join('')}</div>${panels.join('')}</div>`;
  }

  renderFence(node) {
    if (node.block) return node.block.spec.hidden ? '' : this.renderBlock(node.block);
    const word = node.info.split(/\s/)[0];
    if (/^(dataset|block)/.test(word)) return '';
    const language = languageName(word);
    if (!language) this.diagnostics.warn(`no syntax highlighting for "${word}"; showing plain text`, { line: node.line });
    const html = highlightLines(node.text, language ?? 'text').join('\n');
    return `<div class="code" data-lang="${escapeHtml(language ?? word)}"><pre tabindex="0"><code>${html}</code></pre></div>`;
  }

  renderBlock({ id, type, spec, captionHtml }) {
    const title = spec.title ? `<span class="block-title">${escapeHtml(spec.title)}</span>` : '';
    const caption = captionHtml ? `<div class="block-caption">${captionHtml}</div>` : '';
    const head = title || caption ? `<figcaption>${title}${caption}</figcaption>` : '';
    return `<figure class="block block-${type}" id="${escapeHtml(id)}" tabindex="-1" data-block="${escapeHtml(id)}">${head}<div class="block-body"></div></figure>`;
  }

  /** Plain Markdown tables get the same engine as block:table. */
  renderMarkdownTable(node) {
    const id = `table-${++this.tableCount}`;
    const cell = (text, line) => {
      const html = this.inline(text, { line });
      const plain = htmlToText(html);
      return html === escapeHtml(plain) ? plain : { text: plain, html };
    };
    const rows = node.rows.map((row, r) => Object.fromEntries(row.map((text, c) => [`c${c}`, cell(text, node.line + 2 + r)])));
    const columns = node.header.map((text, c) => ({
      field: `c${c}`, label: htmlToText(this.inline(text, { line: node.line })) || `Column ${c + 1}`, type: 'text', format: 'text', align: node.align[c], wrap: true, hidden: false,
    }));
    this.compiled.set(id, { type: 'table', targets: null, model: { rows, columns, pageSize: 10, name: id } });
    return `<figure class="block block-table" data-block="${id}"><div class="block-body"></div></figure>`;
  }

  /** Markdown inside a JSON field: text only, no blocks or datasets. */
  renderFragment(text, where) {
    const nodes = parseBlocks(text.split('\n'), where.line, this.diagnostics);
    const flat = nodes.filter((node) => {
      const allowed = ['paragraph', 'list', 'quote'].includes(node.type) || (node.type === 'fence' && !/^(dataset|block)/.test(node.info));
      if (!allowed) this.diagnostics.error(`a ${node.type} is not supported inside a description`, where);
      return allowed;
    });
    // Every line of a JSON string sits on one source line.
    const pin = (list) => list.forEach((node) => {
      node.line = where.line;
      pin(node.children ?? node.items ?? []);
    });
    pin(flat);
    return this.renderNodes(flat);
  }

  inline(text, where) {
    return renderInline(text, {
      expression: (expression) => {
        try {
          // Keep a number and its unit on one line.
          return String(this.datasets.evaluate(expression)).replace(/(?<=\d) (?=[A-Za-z]{1,2}$)/, '\u00a0');
        } catch (error) {
          this.diagnostics.error(`{{ ${expression} }}: ${error.message}`, where);
          return '';
        }
      },
      link: (target) => this.link(target, where),
      image: (src, alt) => this.image(src, alt, where),
    });
  }

  link(target, where) {
    if (target.startsWith('#')) {
      this.links.push({ target: target.slice(1), where });
      return target;
    }
    if (target.startsWith('ref:')) {
      const ctx = new BlockContext({ id: undefined, line: where.line - 1, text: '', positions: new Map(), datasets: this.datasets, diagnostics: this.diagnostics, embed: (id) => this.embedded.add(id) });
      const payload = ctx.payload(decodeURI(target.slice(4)), '');
      if (!payload) return null;
      this.linkedPayloads[target.slice(4)] = payload;
      return target;
    }
    if (/^(https?:|mailto:)/i.test(target)) return target;
    this.diagnostics.error(`link target "${target}" will not work in a standalone file; use #id, ref:dataset#key, https: or mailto:`, where);
    return null;
  }

  image(src, alt, where) {
    const type = IMAGE_TYPES[path.extname(src).toLowerCase()];
    if (!alt.trim()) this.diagnostics.warn('this image has no description; write what it shows between the square brackets', where);
    if (/^data:image\//.test(src)) return this.weigh(src, 'this image', where);
    if (/^[a-z]+:/i.test(src) || !type) {
      this.diagnostics.error(`image "${src}" must be a local ${Object.keys(IMAGE_TYPES).join(', ')} file, so that it can be embedded`, where);
      return null;
    }
    try {
      return this.weigh(`data:${type};base64,${readReportFile(src, this.files, 'base64')}`, `image "${src}"`, where);
    } catch (error) {
      this.diagnostics.error(error.message, where);
      return null;
    }
  }

  weigh(uri, name, where) {
    this.imageBytes += uri.length;
    if (uri.length > LARGE_IMAGE) this.diagnostics.warn(`${name} adds ${kilobytes(uri.length)} to the report; crop it, scale it down or save it as WebP`, where);
    return uri;
  }

  checkImages() {
    if (this.imageBytes > LARGE_IMAGES) this.diagnostics.warn(`the images add ${kilobytes(this.imageBytes)} to the report; keep only those that a block cannot replace`);
  }

  checkLinks() {
    for (const { target, where } of this.links) {
      const [id, step] = target.split('@');
      if (!this.anchors.has(id)) this.diagnostics.error(`nothing has the id "${id}".${suggest(id, this.anchors)}`, where);
      else if (step !== undefined) {
        const steps = this.compiled.get(id)?.model?.steps;
        if (!this.compiled.get(id)?.invalid && !(Number(step) >= 1 && Number(step) <= (steps?.length ?? 0))) {
          this.diagnostics.error(`"#${target}" points at step ${step}, but "${id}" has ${steps?.length ?? 0} steps`, where);
        }
      }
    }
    const hiddenTarget = this.links.find(({ target }) => this.blocks.some((block) => block.id === target.split('@')[0] && block.spec?.hidden));
    if (hiddenTarget) this.diagnostics.error(`"#${hiddenTarget.target}" points at a hidden block`, hiddenTarget.where);
  }
}
