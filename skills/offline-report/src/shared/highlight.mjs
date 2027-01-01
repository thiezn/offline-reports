/**
 * A small sticky-regex tokenizer. Every language is an ordered list of
 * [tokenClass, pattern] rules tried at the current position; text no rule
 * matches is emitted unstyled. Output is always fully escaped.
 */
export const LANGUAGES = [
  'text', 'json', 'http', 'html', 'xml', 'css', 'javascript', 'typescript', 'python', 'bash', 'sql', 'yaml', 'hcl',
  'go', 'java', 'rust', 'ini', 'dockerfile', 'diff', 'log',
];
const LANGUAGE_ALIASES = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python',
  sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash', yml: 'yaml', terraform: 'hcl', tf: 'hcl', golang: 'go',
  rs: 'rust', toml: 'ini', svg: 'xml', txt: 'text', plain: 'text', plaintext: 'text', patch: 'diff', docker: 'dockerfile',
  postgres: 'sql', jsonl: 'json',
};
export const languageName = (name) => {
  const lower = (name || 'text').toLowerCase();
  return LANGUAGE_ALIASES[lower] || (LANGUAGES.includes(lower) ? lower : null);
};

const HIGHLIGHT_LIMIT = 300000;
const words = (list) => new RegExp(`\\b(?:${list.trim().split(/\s+/).join('|')})\\b(?!\\s*:(?!:))`, 'y');
const NUMBER = /\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/y;
const DOUBLE = /"(?:\\[\s\S]|[^"\\\n])*"?/y;
const SINGLE = /'(?:\\[\s\S]|[^'\\\n])*'?/y;
const SLASH_COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y;
const HASH_COMMENT = /#[^\n]*/y;
const CALL = /\b[A-Za-z_$][\w$]*(?=\()/y;
const PUNCTUATION = /[{}()[\];,.:=<>!&|+\-*/%?^~]+/y;
const IDENTIFIER = /[A-Za-z_$][\w$]*/y;

const JS_RULES = [
  ['comment', SLASH_COMMENT],
  ['string', DOUBLE], ['string', SINGLE], ['string', /`(?:\\[\s\S]|[^`\\])*`?/y],
  ['keyword', words(`async await break case catch class const continue default delete do else export extends finally
    for from function if import in instanceof let new of return static super switch this throw try typeof var void while
    yield interface type enum implements readonly private public protected declare namespace as satisfies`)],
  ['literal', words('true false null undefined NaN Infinity')],
  ['number', NUMBER], ['function', CALL], ['plain', IDENTIFIER], ['punct', PUNCTUATION],
];
const cLike = (keywords) => [
  ['comment', SLASH_COMMENT], ['string', DOUBLE], ['string', /`[^`]*`?/y], ['string', /'(?:\\.|[^'\\\n])'/y],
  ['keyword', words(keywords)], ['literal', words('true false nil null None Some Ok Err')],
  ['number', NUMBER], ['function', CALL], ['plain', IDENTIFIER], ['punct', PUNCTUATION],
];
const MARKUP_RULES = [
  ['comment', /<!--[\s\S]*?(?:-->|$)/y], ['meta', /<[!?][^>]*>?/y],
  ['tag', /<\/?[A-Za-z][\w:.-]*/y], ['tag', /\/?>/y],
  ['attr', /(?<=\s)[@:\w-][\w:.-]*(?=\s*=\s*["'])/y],
  ['string', /(?<==\s*)(?:"[^"]*"?|'[^']*'?)/y], ['literal', /&[#\w]+;/y], ['plain', /[^<&>"'=\s]+/y],
];

const RULES = {
  json: [
    ['key', /"(?:\\.|[^"\\\n])*"(?=\s*:)/y], ['string', DOUBLE], ['literal', /\b(?:true|false|null)\b/y],
    ['number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y], ['punct', /[{}[\],:]+/y],
  ],
  html: MARKUP_RULES,
  xml: MARKUP_RULES,
  css: [
    ['comment', /\/\*[\s\S]*?(?:\*\/|$)/y], ['string', DOUBLE], ['string', SINGLE], ['keyword', /@[\w-]+|!important/y],
    ['attr', /--?[\w-]+(?=\s*:)|[a-z][\w-]*(?=\s*:\s*[^;{}]*[;}])/y], ['literal', /#[\da-fA-F]{3,8}\b/y],
    ['number', /-?\d*\.?\d+(?:%|[a-z]+)?\b/y], ['tag', /[.#][A-Za-z][\w-]*/y], ['plain', /[\w-]+/y], ['punct', PUNCTUATION],
  ],
  javascript: JS_RULES,
  typescript: JS_RULES,
  python: [
    ['comment', HASH_COMMENT], ['string', /[rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/y],
    ['string', /[rbfuRBFU]{0,2}"(?:\\.|[^"\\\n])*"?/y], ['string', /[rbfuRBFU]{0,2}'(?:\\.|[^'\\\n])*'?/y],
    ['meta', /@[\w.]+/y],
    ['keyword', /\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|match|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b/y],
    ['literal', /\b(?:True|False|None|self|cls)\b/y], ['number', NUMBER], ['function', CALL], ['plain', IDENTIFIER], ['punct', PUNCTUATION],
  ],
  bash: [
    ['comment', /(?<=^|\s)#[^\n]*/y], ['string', /"(?:\\[\s\S]|[^"\\])*"?/y], ['string', /'[^']*'?/y],
    ['variable', /\$(?:\{[^}]*\}|\w+|[@#?$!*-])/y],
    ['keyword', /(?<![\w-])(?:if|then|else|elif|fi|for|in|do|done|while|case|esac|function|export|local|return|set|source)(?![\w-])/y],
    ['function', /(?<=^\s*(?:\$ |sudo )?|[|;&]\s*|\$\()[a-zA-Z][\w./-]*/my], ['attr', /(?<=\s)--?[A-Za-z][\w-]*/y],
    ['number', /(?<![\w.-])\d+(?![\w.-])/y], ['plain', /[\w./:@-]+/y], ['punct', /[|&;<>(){}[\]=\\]+/y],
  ],
  sql: [
    ['comment', /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y], ['string', /'(?:''|[^'])*'?/y], ['string', DOUBLE],
    ['keyword', /\b(?:SELECT|FROM|WHERE|AND|OR|NOT|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|DROP|ALTER|ADD|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|ON|AS|GROUP|BY|ORDER|HAVING|LIMIT|OFFSET|UNION|ALL|DISTINCT|CASE|WHEN|THEN|ELSE|END|IN|IS|LIKE|BETWEEN|EXISTS|PRIMARY|KEY|FOREIGN|REFERENCES|DEFAULT|COPY|TO|WITH|GRANT|REVOKE|BEGIN|COMMIT|ROLLBACK|RETURNING|ASC|DESC)\b/iy],
    ['literal', /\b(?:NULL|TRUE|FALSE)\b/iy], ['number', NUMBER], ['function', CALL], ['plain', IDENTIFIER], ['punct', PUNCTUATION],
  ],
  yaml: [
    ['comment', /(?<=^|\s)#[^\n]*/y], ['meta', /^(?:---|\.\.\.)/my], ['key', /[\w."'/$][\w ."'/$-]*(?=:(?:\s|$))/my], ['string', DOUBLE], ['string', SINGLE],
    ['variable', /[&*!][\w!-]+/y], ['literal', /\b(?:true|false|null|yes|no|on|off)\b/y],
    ['number', /(?<![\w.-])-?\d+(?:\.\d+)?(?![\w.:-])/y], ['plain', /[^\s#"',:[\]{}]+/y], ['punct', /[-:,[\]{}|>]+/y],
  ],
  hcl: [
    ['comment', /#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y], ['string', DOUBLE],
    ['keyword', /^\s*(?:resource|data|variable|output|module|provider|terraform|locals|backend)\b/my],
    ['attr', /[A-Za-z_][\w-]*(?=\s*=[^=])/y], ['literal', /\b(?:true|false|null)\b/y], ['number', NUMBER], ['function', CALL], ['plain', /[\w-]+/y], ['punct', PUNCTUATION],
  ],
  go: cLike(`break case chan const continue default defer else fallthrough for func go goto if import interface map
    package range return select struct switch type var string int int64 uint64 bool error byte`),
  java: cLike(`abstract boolean break byte case catch class const continue default do double else enum extends final
    finally float for if implements import instanceof int interface long new package private protected public return
    static super switch this throw throws try void while record var`),
  rust: cLike(`as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move
    mut pub ref return self Self static struct super trait type unsafe use where while u8 u32 u64 i32 i64 usize bool str`),
  ini: [
    ['comment', /^\s*[#;][^\n]*/my], ['tag', /^\s*\[[^\]\n]*\]+/my], ['attr', /^[^=\n[\]]+(?=\s*=)/my], ['string', DOUBLE], ['string', SINGLE],
    ['literal', /\b(?:true|false)\b/y], ['number', NUMBER], ['plain', /[\w.-]+/y],
  ],
  dockerfile: [
    ['comment', /^\s*#[^\n]*/my],
    ['keyword', /^\s*(?:FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|HEALTHCHECK|SHELL|STOPSIGNAL)\b/my],
    ['string', DOUBLE], ['variable', /\$(?:\{[^}]*\}|\w+)/y], ['attr', /(?<=\s)--?[A-Za-z][\w-]*/y], ['plain', /[\w./:@-]+/y],
  ],
  diff: [
    ['meta', /^(?:diff |index |---|\+\+\+)[^\n]*/my], ['function', /^@@[^\n]*/my], ['inserted', /^\+[^\n]*/my], ['deleted', /^-[^\n]*/my], ['plain', /[^\n]+/y],
  ],
  log: [
    ['number', /\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[+-]\d\d:?\d\d)?|\[\d\d\/\w{3}\/\d{4}:[^\]]+\]/y],
    ['deleted', /\b(?:ERROR|FATAL|CRITICAL|CRIT|PANIC|FAIL(?:ED)?|DENIED|error|fatal)\b/y], ['warn', /\b(?:WARN(?:ING)?|warning|warn)\b/y],
    ['inserted', /\b(?:INFO|NOTICE|OK|PASS(?:ED)?|SUCCESS)\b/y], ['comment', /\b(?:DEBUG|TRACE)\b/y],
    ['string', DOUBLE], ['attr', /\b[A-Za-z_][\w.]*(?==)/y], ['literal', /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/y], ['plain', /[\w./:@-]+/y],
  ],
};

export const escapeHtml = (text) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function tokenize(text, language) {
  const rules = RULES[language];
  if (!rules || text.length > HIGHLIGHT_LIMIT) return [['plain', text]];
  const tokens = [];
  let plain = '';
  const flush = () => {
    if (plain) tokens.push(['plain', plain]);
    plain = '';
  };
  let position = 0;
  scan: while (position < text.length) {
    if (text[position] !== '\n') {
      for (const [type, pattern] of rules) {
        pattern.lastIndex = position;
        const match = pattern.exec(text);
        if (match && match[0]) {
          if (type === 'plain') plain += match[0];
          else {
            flush();
            tokens.push([type, match[0]]);
          }
          position += match[0].length;
          continue scan;
        }
      }
    }
    plain += text[position++];
  }
  flush();
  return tokens;
}

/** Start line, headers, then a body highlighted by its declared or apparent content type. */
function tokenizeHttp(text) {
  const split = /\r?\n\r?\n/.exec(text);
  const head = split ? text.slice(0, split.index) : text;
  const tokens = [];
  head.split('\n').forEach((line, index) => {
    if (index) tokens.push(['plain', '\n']);
    const request = /^([A-Z]+)( )(\S+)(.*)$/.exec(line);
    const response = /^(HTTP\/[\d.]+)( )(\d{3})(.*)$/.exec(line);
    const header = /^([\w-]+)(:)(.*)$/.exec(line);
    if (index === 0 && response) {
      const tone = response[3] < '300' ? 'inserted' : response[3] < '400' ? 'number' : response[3] < '500' ? 'warn' : 'deleted';
      tokens.push(['meta', response[1]], ['plain', ' '], [tone, response[3] + response[4]]);
    } else if (index === 0 && request) {
      tokens.push(['keyword', request[1]], ['plain', ' '], ['string', request[3]], ['meta', request[4]]);
    } else if (header) tokens.push(['key', header[1]], ['punct', ':'], ['plain', header[3]]);
    else tokens.push(['plain', line]);
  });
  if (split) {
    const body = text.slice(split.index + split[0].length);
    const declared = /^content-type:\s*([^\s;]+)/im.exec(head)?.[1] ?? '';
    const language = /json/.test(declared) || /^\s*[{[]/.test(body) ? 'json' : /html|xml/.test(declared) || /^\s*</.test(body) ? 'html' : 'text';
    tokens.push(['plain', split[0].replace(/\r/g, '')], ...tokenize(body, language));
  }
  return tokens;
}

/** Highlight into one HTML string per source line. */
export function highlightLines(source, language) {
  const text = source.replace(/\r\n/g, '\n');
  const tokens = language === 'http' ? tokenizeHttp(text) : tokenize(text, language);
  const lines = [''];
  for (const [type, value] of tokens) {
    value.split('\n').forEach((part, index) => {
      if (index) lines.push('');
      if (!part) return;
      const html = escapeHtml(part);
      lines[lines.length - 1] += type === 'plain' ? html : `<span class="tk-${type}">${html}</span>`;
    });
  }
  return lines;
}

/** Turns "3-5,9" into a Set of line numbers. */
export function parseLineRanges(ranges) {
  const lines = new Set();
  for (const part of (ranges || '').split(',').filter(Boolean)) {
    const [from, to = from] = part.split('-').map(Number);
    for (let line = from; line <= Math.min(to, from + 5000); line++) lines.add(line);
  }
  return lines;
}
