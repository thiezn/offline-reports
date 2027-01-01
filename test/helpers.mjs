import { buildReport } from '../skills/offline-report/src/build.mjs';

export const SKILL = new URL('../skills/offline-report/', import.meta.url);

/** Builds a report from a body; the front matter is supplied unless given. */
export function build(body, options) {
  const source = body.startsWith('---') ? body : `---\ntitle: Test\n---\n\n${body}`;
  const { html, diagnostics } = buildReport(source, options);
  return { html, errors: diagnostics.errors, warnings: diagnostics.warnings, messages: diagnostics.errors.map((e) => e.message).join('\n') };
}

export const block = (type, spec) => `\`\`\`block:${type}\n${JSON.stringify(spec, null, 2)}\n\`\`\`\n`;
export const dataset = (attributes, text) => `\`\`\`dataset ${attributes}\n${text}\n\`\`\`\n`;

/** The data island, as the browser will read it. */
export const embedded = (html) => JSON.parse(html.match(/<script type="application\/json" id="report-data">(.*?)<\/script>/s)[1]);
