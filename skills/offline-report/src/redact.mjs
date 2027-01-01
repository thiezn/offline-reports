// Finds secrets by their format or by the name beside them, and replaces them with a marker that says what they were.
// Formats follow the vendors' documentation, Microsoft.Security.Utilities for Azure, and the rules of gitleaks.

// A token may start after any other character, an escaped line break ("\n" in JSON) or a percent escape.
const START = String.raw`(?<=^|[^A-Za-z0-9]|\\[nrt]|%[0-9A-Fa-f]{2})`;
const QUOTE = String.raw`(?:\\*["'\x60])?`;
const IS = String.raw`${QUOTE}\s{0,8}(?:=>|:=|[:=>]|%3[Dd])\s{0,8}${QUOTE}`;
const IS_OR_SPACE = String.raw`(?:${IS}|\s{1,8}${QUOTE})`;
const AWS_ID = '(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}';
const GCP_ID = 'GOOG(?:[A-Z0-9]{57}|[A-Z0-9]{20})';

/** The longest text that every match of a pattern contains, if it is easy to tell. Looking for it first is far quicker. */
function fixedText(body) {
  const rest = body
    .replace(/(?:\(\?:[^()]*\)|\[[^\]]*\]|\\d|\\?.(?=[{?*]))(?:\{[^}]*\}|[?*+])?/g, '\n')
    .replace(/\\([.+])/g, (_, symbol) => symbol);
  if (/[()|{}\\?*]/.test(rest)) return '';
  return rest.split('\n').reduce((best, part) => (part.length > best.length ? part : best), '');
}

/** A secret recognised by its own format. */
const token = (kind, body, after = '[A-Za-z0-9]') => ({ kind, needs: fixedText(body), pattern: new RegExp(`${START}(?<secret>${body})(?!${after})`, 'gd') });
/** A secret recognised by what stands before it. */
const after = (kind, before, body, options = {}) => ({ kind, pattern: new RegExp(`${before}(?<secret>${body})`, `gd${options.exact ? '' : 'i'}`), ...options });

const decodesToCredentials = (value) => /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(Buffer.from(value, 'base64').toString('latin1'));
const hasDigit = (value) => /\d/.test(value);
const looksRandom = (value) => hasDigit(value) || value.length >= 20;
const BASE64 = '[A-Za-z0-9+/]';
const TOKEN68 = '[A-Za-z0-9._~+/-]*[A-Za-z0-9_/+-]=*';
const AUTHORIZATION = `authorization${IS}`;

// The user name in "https://token:secret@host" is not a label; the rule for passwords in URLs handles it.
const NOT_IN_URL = String.raw`(?<!://[^\s:@/]{0,200}:)`;

const named = (kind, names) => [
  after(kind, String.raw`(?:${names})(?:[_-]?(?:base64|b64))?${QUOTE}\s{0,8}(?:=>|:=|[:=])\s{0,8}\\*["'\x60]`, String.raw`(?:\\[^"'\x60nrt\s]|[^"'\x60\s\\]){6,}(?=\\*["'\x60])`, { loose: true }),
  after(kind, String.raw`(?:${names})(?:[_-]?(?:base64|b64))?(?:${IS}|(?<=--[\w-]{1,40})\s{1,8})`, String.raw`${NOT_IN_URL}[^\s"'\x60,;&<>(){}\[\]\\]{6,}(?![(\[])`, { loose: true, accept: hasDigit }),
];

/** In order of precedence: where findings overlap, the first rule names the marker. */
const RULES = [
  // Private keys, also inside JSON strings and when the end was cut off.
  { kind: 'PRIVATE_KEY', pattern: /-----BEGIN ((?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?)-----(?:\s|\\+[nr]){0,8}(?<secret>[^\s\\][\s\S]{0,20000}?)(?:\s|\\+[nr]){0,8}-----END \1-----/gd },
  { kind: 'PRIVATE_KEY', pattern: /-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----(?:\s|\\+[nr]){1,8}(?<secret>[A-Za-z0-9+/=]{20,}(?:(?:\s|\\+[nr]){1,8}[A-Za-z0-9+/=]{20,})*)/gd },
  { kind: 'PRIVATE_KEY', pattern: /PuTTY-User-Key-File-\d[\s\S]{0,4000}?Private-Lines: \d+\s+(?<secret>[A-Za-z0-9+/=]+(?:\r?\n[A-Za-z0-9+/=]+(?![\w-]*:))*)/gd },
  token('AGE_SECRET_KEY', 'AGE-SECRET-KEY-1[0-9A-Z]{58}'),

  // AWS
  token('AWS_ACCESS_KEY', AWS_ID),
  after('AWS_SECRET_KEY', `(?:secret_?access_?key|aws_?secret(?:_?key)?|--secret-key)${IS_OR_SPACE}`, `${BASE64}{40}(?!${BASE64}|=)`),
  after('AWS_SECRET_KEY', String.raw`${AWS_ID}(?:\\[nrt]|["'\s,;:|]){1,8}`, `${BASE64}{40}(?!${BASE64}|=)`, { exact: true }),
  after('AWS_SESSION_TOKEN', `(?:aws_?session_?token|aws_?security_?token|x-amz-security-token|session_?token)${IS_OR_SPACE}`, '[A-Za-z0-9+/=%_-]{16,}', { accept: looksRandom }),
  after('AWS_SIGNATURE', String.raw`(?:x-amz-signature${IS}|signedheaders=[a-z0-9;_-]{1,2000},?\s{0,8}signature=)`, '[0-9a-f]{64}(?![0-9a-f])'),
  token('AWS_BEDROCK_API_KEY', `ABSK${BASE64}{100,}={0,2}`),
  token('AWS_BEDROCK_API_KEY', `bedrock-api-key-${BASE64}{20,}={0,2}`),

  // Google Cloud
  token('GCP_API_KEY', 'AIza[A-Za-z0-9_-]{35}', '[A-Za-z0-9_-]'),
  token('GCP_API_KEY', String.raw`AQ\.[A-Za-z0-9_-]{30,}`),
  token('GCP_OAUTH_CLIENT_SECRET', 'GOCSPX-[A-Za-z0-9_-]{20,}'),
  token('GCP_ACCESS_TOKEN', String.raw`ya29\.[A-Za-z0-9._-]{15,}`),
  token('GCP_REFRESH_TOKEN', '1//0[A-Za-z0-9_-]{30,}'),
  token('GCP_HMAC_ACCESS_ID', GCP_ID),
  after('GCP_HMAC_SECRET', String.raw`${GCP_ID}(?:\\[nrt]|["'\s,;:|]){1,8}`, `${BASE64}{40}(?!${BASE64}|=)`, { exact: true }),
  after('GCP_SIGNATURE', `x-goog-signature${IS}`, '[0-9a-f]{64,}'),

  // Azure. The fixed letters near the end are signatures that Microsoft builds into its keys.
  token('AZURE_STORAGE_KEY', `${BASE64}{76}\\+ASt${BASE64}{5}[AQgw]==`, '='),
  token('AZURE_COSMOS_DB_KEY', `${BASE64}{76}ACDb${BASE64}{5}[AQgw]==`, '='),
  token('AZURE_API_MANAGEMENT_KEY', `${BASE64}{76}APIM${BASE64}{5}[AQgw]==`, '='),
  token('AZURE_KEY', `${BASE64}{76}\\+(?:ABa|AMC)${BASE64}{5}[AQgw]==`, '='),
  token('AZURE_SHARED_ACCESS_KEY', `${BASE64}{33}(?:AIoT|\\+(?:ASb|AEh|ARm))[A-P]${BASE64}{5}=`, '='),
  token('AZURE_REDIS_KEY', `${BASE64}{33}AzCa[A-P]${BASE64}{5}=`, '='),
  token('AZURE_CONTAINER_REGISTRY_KEY', `${BASE64}{42}\\+ACR[A-D]${BASE64}{5}`, '[A-Za-z0-9+/=]'),
  token('AZURE_SEARCH_KEY', '[A-Za-z0-9]{42}AzSe[A-D][A-Za-z0-9]{5}'),
  token('AZURE_FUNCTION_KEY', '[A-Za-z0-9_-]{44}AzFu[A-Za-z0-9_-]{5}[AQgw]==', '='),
  token('AZURE_DEVOPS_TOKEN', '[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}'),
  token('AZURE_KEY', '[A-Za-z0-9]{52}JQQJ9[9DH][A-Za-z0-9][A-L][A-Za-z0-9]{24}(?:[A-Za-z0-9]{2}==)?', '[A-Za-z0-9=]'),
  { kind: 'AZURE_CLIENT_SECRET', pattern: /(?<![A-Za-z0-9_~.-])(?<secret>[A-Za-z0-9_~.-]{3}[78]Q~[A-Za-z0-9_~.-]{31,34})(?![A-Za-z0-9_~-])/gd },
  token('AZURE_REFRESH_TOKEN', String.raw`[01]\.A[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_.-]{100,}`),
  after('AZURE_STORAGE_KEY', `(?:account|storage)_?key${IS_OR_SPACE}`, `${BASE64}{86}==`),
  after('AZURE_SHARED_ACCESS_KEY', `shared_?access_?key${IS}`, `${BASE64}{20,}={0,2}`),
  after('AZURE_APP_CONFIGURATION_SECRET', String.raw`\.azconfig\.io;Id=[^;\s]{1,200};Secret=`, `${BASE64}{20,}={0,2}`),
  after('AZURE_SAS_SIGNATURE', String.raw`(?:[?&;\s]|\\u0026|%26|&amp;)sig(?:=|%3D)`, '[A-Za-z0-9+/%]{20,}={0,2}'),

  // Tokens of other services
  token('GITHUB_TOKEN', String.raw`ghs_\d+_eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`),
  token('GITHUB_TOKEN', '(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})'),
  token('GITLAB_TOKEN', String.raw`gl(?:pat|dt|rt|cbt|ptt|ft|oas|soat|agent|imt|ffct)-[A-Za-z0-9_-]{20,}(?:\.[a-z0-9]{2,}){0,2}`),
  token('SLACK_TOKEN', '(?:xox[abceoprs]|xapp)-[A-Za-z0-9-]{10,}'),
  { kind: 'SLACK_WEBHOOK', pattern: /hooks\.slack\.com\/(?:services|workflows|triggers)\/(?<secret>[A-Za-z0-9+/]{20,})/gd },
  { kind: 'DISCORD_WEBHOOK', pattern: /discord(?:app)?\.com\/api\/webhooks\/\d{15,}\/(?<secret>[A-Za-z0-9_-]{50,})/gd },
  token('TELEGRAM_BOT_TOKEN', String.raw`\d{8,10}:AA[A-Za-z0-9_-]{33}`),
  token('STRIPE_KEY', '(?:[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9+/=]{24,})'),
  token('ANTHROPIC_API_KEY', 'sk-ant-[A-Za-z0-9_-]{20,}'),
  token('OPENAI_API_KEY', 'sk-(?:(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})'),
  token('HUGGING_FACE_TOKEN', 'hf_[A-Za-z0-9]{30,}'),
  token('NPM_TOKEN', 'npm_[A-Za-z0-9]{36}'),
  token('PYPI_TOKEN', 'pypi-[A-Za-z0-9_-]{50,}'),
  token('NUGET_API_KEY', 'oy2[a-z2-7]{43}'),
  token('DOCKER_TOKEN', 'dckr_(?:pat|oat)_[A-Za-z0-9_-]{20,}'),
  token('VAULT_TOKEN', String.raw`hv[sbr]\.[A-Za-z0-9_-]{20,}`),
  token('TERRAFORM_TOKEN', String.raw`[A-Za-z0-9]{14}\.atlasv1\.[A-Za-z0-9_=-]{60,}`),
  token('ATLASSIAN_TOKEN', 'ATATT3[A-Za-z0-9_=-]{50,}'),
  token('DATABRICKS_TOKEN', 'dapi[a-f0-9]{32}(?:-\\d)?'),
  token('DIGITALOCEAN_TOKEN', 'do[opr]_v1_[a-f0-9]{64}'),
  token('GRAFANA_TOKEN', '(?:glsa_[A-Za-z0-9]{32}_[A-Fa-f0-9]{8}|glc_[A-Za-z0-9+/]{32,}={0,3})'),
  token('NEW_RELIC_KEY', 'NRAK-[A-Z0-9]{27}'),
  token('SENDGRID_API_KEY', String.raw`SG\.[A-Za-z0-9_-]{20,24}\.[A-Za-z0-9_-]{39,50}`),
  token('TWILIO_API_KEY', 'SK[0-9a-f]{32}'),
  token('SHOPIFY_TOKEN', 'shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}'),

  // JSON Web Tokens: signed (three parts) and encrypted (five)
  token('JWT_TOKEN', String.raw`eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|\.eyJ[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*)?)`),

  // HTTP authentication
  after('HTTP_BASIC_CREDENTIALS', `${AUTHORIZATION}basic\\s{1,8}`, `${BASE64}{4,}={0,2}`),
  after('HTTP_BASIC_CREDENTIALS', String.raw`\bbasic\s{1,8}`, `${BASE64}{8,}={0,2}`, { accept: decodesToCredentials }),
  after('HTTP_NTLM_TOKEN', String.raw`\b(?:ntlm|negotiate)\s{1,8}(?=TlRMTVNT)`, `${BASE64}{8,}={0,2}`),
  after('HTTP_NEGOTIATE_TOKEN', String.raw`\b(?:negotiate|kerberos)\s{1,8}`, `${BASE64}{16,}={0,2}`, { accept: hasDigit }),
  after('HTTP_BEARER_TOKEN', `${AUTHORIZATION}(?:bearer|dpop)\\s{1,8}`, TOKEN68, { loose: true, accept: (value) => value.length >= 6 }),
  after('HTTP_BEARER_TOKEN', String.raw`\b(?:bearer|dpop)(?:\s|%20){1,8}`, TOKEN68, { accept: (value) => value.length >= 16 && hasDigit(value) }),
  after('HTTP_DIGEST_RESPONSE', String.raw`\bdigest\s[^\r\n]{0,2000}?\bresponse=\\*"?`, '[0-9a-f]{32,128}'),
  // Any other scheme, such as Token, ApiKey, SharedKey, Hawk, HOBA or OAuth 1, and a bare value.
  after('HTTP_AUTHORIZATION', `${AUTHORIZATION}(?!aws4-|digest\\s|basic\\s)(?:[a-z][\\w-]{0,40}\\s{1,8})?`, String.raw`[a-z_]{1,40}=\\*"[^"\r\n]{0,2000}"(?:,\s{0,8}[a-z_]{1,40}=\\*"[^"\r\n]{0,2000}"){0,20}|[^\s"'\x60\\,]{8,}`, { loose: true, accept: looksRandom }),
  {
    kind: 'SESSION_COOKIE', loose: true, pattern: /\b(?:set-)?cookie(?:\\*["'])?\s{0,8}:\s{0,8}(?<secret>[^\r\n]{1,8192})/gid,
    inside: /(?:sess|sid|auth|token|jwt|remember|csrf|xsrf)[\w.%-]{0,64}=(?<secret>[^;,\s"'\\]{6,})/gid,
  },
  after('SAML_RESPONSE', `SAML(?:Response|Request)${IS}`, '[A-Za-z0-9+/%=]{32,}'),

  // Passwords in URLs and commands
  after('PASSWORD', String.raw`(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{1,30}://[^\s:@/"'<>]{0,200}:`, String.raw`[^\s@/"'<>]{1,256}(?=@)`, { loose: true }),
  after('PASSWORD', String.raw`\bcurl\b(?:[^\r\n]|\\\r?\n){0,2000}?\s(?:-u|--user)[ =]{0,4}${QUOTE}[^\s:"']{1,200}:`, String.raw`[^\s"'\\]{1,256}`, { loose: true }),

  // Values with a telling name, when nothing above knew the format
  ...named('PASSWORD', 'password|passwd|passphrase|(?<![a-z])pwd(?!=/)'),
  ...named('API_KEY', 'api[_-]?key|access[_-]?key|account[_-]?key|subscription[_-]?key|functions?[_-]?key|signing[_-]?key|encryption[_-]?key|private[_-]?key'),
  ...named('CLIENT_SECRET', 'client[_-]?secret'),
  ...named('SECRET', 'secret(?:[_-]?key)?'),
  ...named('TOKEN', 'token|sessionid|session[_-]id'),
];

/** Values that stand for a secret but are none: variables, templates, paths, masks and words from documentation. */
const PLACEHOLDERS = [
  /^\$(?:[A-Z_][A-Z0-9_]*$|[({])/, /^(?:<.*|\{[\w.{ -]*\}{0,2}|\[[^\]]*\]?|%[A-Z_]+%|%[sdv])$/, /^(?:\*{3,}|\.{3,}|[xX]{4,})$/,
  /^(?:arn:|https?:\/\/)/, /^\/[a-z_./-]+$/, /^your[_-]/i,
  /^(?:redacted|password|passwd|string|secret|token|null|none|undefined|true|false|required|optional|hidden|placeholder)$/i,
];
const isPlaceholder = (value) => PLACEHOLDERS.some((pattern) => pattern.test(value));

/** Every secret in the text as { kind, start, end }, in order and without overlaps. */
export function findSecrets(text) {
  const found = [];
  for (const rule of RULES) {
    if (rule.needs && !text.includes(rule.needs)) continue;
    for (const match of text.matchAll(rule.pattern)) {
      const [offset] = match.indices.groups.secret;
      const hits = rule.inside ? [...match.groups.secret.matchAll(rule.inside)].map((hit) => ({ value: hit.groups.secret, start: offset + hit.indices.groups.secret[0] })) : [{ value: match.groups.secret, start: offset }];
      for (const { value, start } of hits) {
        if (!value || value.startsWith('[REDACTED_') || (rule.loose && isPlaceholder(value)) || (rule.accept && !rule.accept(value))) continue;
        found.push({ kind: rule.kind, start, end: start + value.length, rank: RULES.indexOf(rule) });
      }
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const item of found) {
    const last = merged.at(-1);
    if (!last || item.start >= last.end) merged.push({ ...item });
    else {
      // Cover both, so that no part of either stays behind.
      last.end = Math.max(last.end, item.end);
      if (item.rank < last.rank) Object.assign(last, { kind: item.kind, rank: item.rank });
    }
  }
  return merged.map(({ kind, start, end }) => ({ kind, start, end }));
}

/** Returns the text with markers, and what was replaced: kind and line, never the secret. */
export function redact(text) {
  const findings = [];
  let out = '';
  let position = 0;
  let line = 1;
  for (const { kind, start, end } of findSecrets(text)) {
    const between = text.slice(position, start);
    line += between.split('\n').length - 1;
    findings.push({ kind, line });
    out += `${between}[REDACTED_${kind}]`;
    line += text.slice(start, end).split('\n').length - 1;
    position = end;
  }
  return { text: out + text.slice(position), findings };
}

/** How many secrets of each kind the text holds, most frequent first: [[kind, count], ...]. */
export function countSecrets(text) {
  const counts = new Map();
  for (const { kind } of findSecrets(text)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : 1));
}

export const KINDS = [...new Set(RULES.map((rule) => rule.kind))];
