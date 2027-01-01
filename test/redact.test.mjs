// All secrets here are made up at run time, so that secret scanners do not trip over this file.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, chmodSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadCases } from '../evals/cases.mjs';
import { main } from '../skills/offline-report/src/cli.mjs';
import { KINDS, redact } from '../skills/offline-report/src/redact.mjs';
import { build, embedded, SKILL } from './helpers.mjs';

const from = (alphabet) => (length) => Array.from({ length }, (_, i) => alphabet[(i * 7 + 3) % alphabet.length]).join('');
const upper = from('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
const mixed = from('aB3dE5gH7jK9mN1pQ2rS4tU6vW8xYz0');
const digits = from('1234567890');
const hex = from('0123456789abcdef');
const b64 = (text) => Buffer.from(text).toString('base64');
const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

const aws = `AKIA${upper(16)}`;
const awsSecret = `${mixed(20)}/${mixed(18)}+`;
const jwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: 'anna', exp: 1 })}.${mixed(43)}`;
const basic = b64('anna:hunter2');
const pem = (type, body) => `-----BEGIN ${type}-----${body}-----END ${type}-----`;
const pemBody = Array.from({ length: 4 }, () => mixed(64)).join('\n');
const goog = `GOOG${upper(57)}`;

/** Kind, text before the secret, the secret, text after it. */
const CASES = [
  ['AWS_ACCESS_KEY', 'key ', aws, ' used'],
  ['AWS_ACCESS_KEY', '{"accessKeyId":"', `ASIA${upper(16)}`, '"}'],
  ['AWS_ACCESS_KEY', '?X-Amz-Credential=', aws, '%2F20250311%2Feu-west-1%2Fs3%2Faws4_request'],
  ['AWS_ACCESS_KEY', '"log": "line one\\n', aws, '\\nline two"'],
  ['AWS_SECRET_KEY', 'aws_secret_access_key = ', awsSecret, '\n'],
  ['AWS_SECRET_KEY', '"SecretAccessKey" : "', awsSecret, '",'],
  ['AWS_SECRET_KEY', 'export AWS_SECRET_ACCESS_KEY="', awsSecret, '"'],
  ['AWS_SECRET_KEY', '<SecretAccessKey>', awsSecret, '</SecretAccessKey>'],
  ['AWS_SECRET_KEY', 'aws configure set aws_secret_access_key ', awsSecret, ''],
  ['AWS_SESSION_TOKEN', 'aws_session_token=', `${mixed(200)}==`, '\n'],
  ['AWS_SESSION_TOKEN', 'X-Amz-Security-Token: ', `${mixed(200)}/+`, '\r\n'],
  ['AWS_SIGNATURE', '&X-Amz-Signature=', hex(64), ' HTTP/1.1'],
  ['AWS_SIGNATURE', 'SignedHeaders=host;x-amz-date, Signature=', hex(64), ''],
  ['AWS_BEDROCK_API_KEY', 'AWS_BEARER_TOKEN_BEDROCK=', `ABSK${mixed(128)}`, ''],
  ['GCP_API_KEY', '?key=', `AIza${mixed(35)}`, '&alt=json'],
  ['GCP_API_KEY', 'x-goog-api-key: ', `AQ.Ab8${mixed(48)}`, '\n'],
  ['GCP_OAUTH_CLIENT_SECRET', '"client_secret":"', `GOCSPX-${mixed(28)}`, '"'],
  ['GCP_ACCESS_TOKEN', 'token ', `ya29.a0${mixed(120)}`, ' ok'],
  ['GCP_REFRESH_TOKEN', '"refresh_token": "', `1//0${mixed(95)}`, '"'],
  ['GCP_HMAC_ACCESS_ID', 'id ', goog, ' ok'],
  ['GCP_SIGNATURE', '&X-Goog-Signature=', hex(512), ''],
  ['AZURE_STORAGE_KEY', 'DefaultEndpointsProtocol=https;AccountName=demo;AccountKey=', `${mixed(86)}==`, ';EndpointSuffix=core.windows.net'],
  ['AZURE_STORAGE_KEY', 'found ', `${mixed(76)}+ASt${mixed(5)}A==`, ' here'],
  ['AZURE_COSMOS_DB_KEY', 'found ', `${mixed(76)}ACDb${mixed(5)}A==`, ' here'],
  ['AZURE_API_MANAGEMENT_KEY', 'found ', `${mixed(76)}APIM${mixed(5)}A==`, ' here'],
  ['AZURE_KEY', 'found ', `${mixed(76)}+ABa${mixed(5)}A==`, ' here'],
  ['AZURE_KEY', 'found ', `${mixed(52)}JQQJ99BAA${mixed(23)}`, ' here'],
  ['AZURE_SHARED_ACCESS_KEY', 'Endpoint=sb://demo.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=', `${mixed(43)}=`, ''],
  ['AZURE_SHARED_ACCESS_KEY', 'found ', `${mixed(33)}+ASbA${mixed(5)}=`, ' here'],
  ['AZURE_REDIS_KEY', 'found ', `${mixed(33)}AzCaA${mixed(5)}=`, ' here'],
  ['AZURE_CONTAINER_REGISTRY_KEY', 'found ', `${mixed(42)}+ACRA${mixed(5)}`, ' here'],
  ['AZURE_SEARCH_KEY', 'api-key: ', `${mixed(42)}AzSeA${mixed(5)}`, '\n'],
  ['AZURE_FUNCTION_KEY', '?code=', `${mixed(44)}AzFu${mixed(5)}A==`, ''],
  ['AZURE_DEVOPS_TOKEN', 'found ', `${mixed(76)}AZDO${mixed(4)}`, ' here'],
  ['AZURE_CLIENT_SECRET', 'AZURE_CLIENT_SECRET=', `aB-8Q~${mixed(34)}`, '\n'],
  ['AZURE_CLIENT_SECRET', '"', `-~.7Q~${mixed(31)}`, '"'],
  ['AZURE_REFRESH_TOKEN', '"', `0.AX${mixed(60)}.AgA${mixed(300)}`, '"'],
  ['AZURE_APP_CONFIGURATION_SECRET', 'Endpoint=https://demo.azconfig.io;Id=ab-l0:x;Secret=', `${mixed(43)}=`, ''],
  ['AZURE_SAS_SIGNATURE', '?sv=2024-11-04&sr=b&sp=r&sig=', `${mixed(40)}%2Fa%3D`, '&se=2025'],
  ['AZURE_SAS_SIGNATURE', '"url":"https://x/?sp=r\\u0026sig=', `${mixed(43)}%3D`, '"'],
  ['GITHUB_TOKEN', 'git clone https://x-access-token:', `ghp_${mixed(36)}`, '@github.com/a/b'],
  ['GITHUB_TOKEN', '', `github_pat_${mixed(22)}_${mixed(59)}`, '\n'],
  ['GITHUB_TOKEN', 'token=', `ghs_12345_${jwt}`, '\n'],
  ['GITLAB_TOKEN', 'PRIVATE-TOKEN: ', `glpat-${mixed(20)}`, '\n'],
  ['SLACK_TOKEN', '', `xoxb-${digits(12)}-${digits(12)}-${mixed(24)}`, ' '],
  ['SLACK_WEBHOOK', 'https://hooks.slack.com/services/', `T${upper(8)}/B${upper(8)}/${mixed(24)}`, ''],
  ['DISCORD_WEBHOOK', `https://discord.com/api/webhooks/${digits(18)}/`, mixed(68), ''],
  ['TELEGRAM_BOT_TOKEN', 'bot ', `${digits(10)}:AA${mixed(33)}`, ' '],
  ['STRIPE_KEY', '', `sk_live_${mixed(24)}`, ' '],
  ['ANTHROPIC_API_KEY', 'x-api-key: ', `sk-ant-api03-${mixed(93)}AA`, '\n'],
  ['OPENAI_API_KEY', 'OPENAI_API_KEY=', `sk-proj-${mixed(150)}`, '\n'],
  ['HUGGING_FACE_TOKEN', '', `hf_${mixed(34)}`, ' '],
  ['NPM_TOKEN', '_authToken=', `npm_${mixed(36)}`, '\n'],
  ['PYPI_TOKEN', '', `pypi-${mixed(90)}`, ' '],
  ['NUGET_API_KEY', '', `oy2${from('abcdefghijklmnopqrstuvwxyz234567')(43)}`, ' '],
  ['DOCKER_TOKEN', '', `dckr_pat_${mixed(27)}`, ' '],
  ['VAULT_TOKEN', 'X-Vault-Token: ', `hvs.${mixed(95)}`, '\n'],
  ['TERRAFORM_TOKEN', '', `${mixed(14)}.atlasv1.${mixed(67)}`, ' '],
  ['ATLASSIAN_TOKEN', '', `ATATT3${mixed(186)}`, ' '],
  ['DATABRICKS_TOKEN', '', `dapi${hex(32)}`, ' '],
  ['DIGITALOCEAN_TOKEN', '', `dop_v1_${hex(64)}`, ' '],
  ['GRAFANA_TOKEN', '', `glsa_${mixed(32)}_${hex(8)}`, ' '],
  ['NEW_RELIC_KEY', '', `NRAK-${upper(27)}`, ' '],
  ['SENDGRID_API_KEY', '', `SG.${mixed(22)}.${mixed(43)}`, ' '],
  ['TWILIO_API_KEY', '', `SK${hex(32)}`, ' '],
  ['SHOPIFY_TOKEN', '', `shpat_${hex(32)}`, ' '],
  ['AGE_SECRET_KEY', '', `AGE-SECRET-KEY-1${upper(58)}`, '\n'],
  ['JWT_TOKEN', 'id_token=', jwt, '&state=1'],
  ['JWT_TOKEN', 'Authorization: Bearer ', jwt, '\n'],
  ['JWT_TOKEN', 'DPoP: ', jwt, '\n'],
  ['JWT_TOKEN', 'encrypted ', `${b64url({ alg: 'dir', enc: 'A256GCM' })}..${mixed(16)}.${mixed(40)}.${mixed(22)}`, ' end'],
  ['HTTP_BASIC_CREDENTIALS', 'Authorization: Basic ', basic, '\r\n'],
  ['HTTP_BASIC_CREDENTIALS', "{'proxy-authorization': 'basic ", basic, "'}"],
  ['HTTP_BASIC_CREDENTIALS', '"name":"Authorization","value":"Basic ', basic, '"'],
  ['HTTP_BEARER_TOKEN', 'authorization: bearer ', 'abcdef', '\n'],
  ['HTTP_BEARER_TOKEN', "curl -H 'Authorization: Bearer ", mixed(40), "' https://a.example"],
  ['HTTP_BEARER_TOKEN', 'Authorization: DPoP ', `${mixed(20)}.${mixed(10)}~`, '\n'.replace('\n', ' \n')],
  ['HTTP_DIGEST_RESPONSE', 'Authorization: Digest username="anna", realm="x", nonce="abc123", uri="/", qop=auth, response="', hex(32), '", opaque="q"'],
  ['HTTP_NTLM_TOKEN', 'Authorization: NTLM ', b64('NTLMSSP\0\x03\0\0\0 some binary response 1'), '\r\n'],
  ['HTTP_NEGOTIATE_TOKEN', 'Authorization: Negotiate ', `YII${mixed(400)}=`, '\r\n'],
  ['HTTP_AUTHORIZATION', 'Authorization: Token ', mixed(20), '\n'],
  ['HTTP_AUTHORIZATION', 'Authorization: SharedKey ', `demo:${mixed(43)}=`, '\n'],
  ['HTTP_AUTHORIZATION', 'Authorization: OAuth ', `oauth_token="${mixed(12)}", oauth_signature="${mixed(20)}%3D"`, '\n'],
  ['HTTP_AUTHORIZATION', 'Authorization: ', mixed(24), '\n'],
  ['SESSION_COOKIE', 'Cookie: theme=dark; PHPSESSID=', mixed(26), '; lang=en'],
  ['SESSION_COOKIE', 'Set-Cookie: auth_token=', mixed(26), '; HttpOnly; Path=/'],
  ['SAML_RESPONSE', 'SAMLResponse=', `PHNhbWw${mixed(100)}%3D`, '&RelayState=x'],
  ['PASSWORD', 'DATABASE_URL=postgres://app:', 's3cr3t!', '@db.internal:5432/orders'],
  ['PASSWORD', 'curl -s -u admin:', 'letmein', ' https://a.example'],
  ['PASSWORD', 'DB_PASSWORD=', 'hunter2', '\n'],
  ['PASSWORD', '"password": "', '$ecret/one', '"'],
  ['PASSWORD', 'user=anna&password=', 'hunter2%21', '&go=1'],
  ['PASSWORD', 'mysql --password ', 'hunter22', ' -h db'],
  ['PASSWORD', '{\\"password\\":\\"', 'hunter-two', '\\"}'],
  ['API_KEY', 'X-Api-Key: ', mixed(32), '\n'],
  ['API_KEY', 'Ocp-Apim-Subscription-Key: ', hex(32), '\n'],
  ['CLIENT_SECRET', 'client_secret=', mixed(24), '&grant_type=client_credentials'],
  ['SECRET', "SECRET_KEY = '", 'django-insecure', "'"],
  ['TOKEN', 'access_token: "', mixed(24), '"'],
  ['PRIVATE_KEY', '-----BEGIN RSA PRIVATE KEY-----\n', pemBody, '\n-----END RSA PRIVATE KEY-----\n'],
  ['PRIVATE_KEY', '-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n', `Comment: x\n\n${pemBody}\n=abcd`, '\n-----END PGP PRIVATE KEY BLOCK-----'],
  ['PRIVATE_KEY', '"private_key": "-----BEGIN PRIVATE KEY-----\\n', pemBody.replaceAll('\n', '\\n'), '\\n-----END PRIVATE KEY-----\\n", "client_email": "a@b"'],
  ['PRIVATE_KEY', '-----BEGIN OPENSSH PRIVATE KEY-----\n', pemBody, '\nThen the log was cut off.'],
  ['PRIVATE_KEY', 'PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nPrivate-Lines: 1\n', mixed(48), '\nPrivate-MAC: x\n'],
];

test('each format is replaced exactly, and nothing around it', () => {
  for (const [kind, before, secret, after] of CASES) {
    assert.equal(redact(before + secret + after).text, `${before}[REDACTED_${kind}]${after}`, `${kind} after ${JSON.stringify(before.slice(-60))}`);
  }
  const pair = redact(`${aws},${awsSecret}\n${goog},${awsSecret}\n`);
  assert.equal(pair.text, '[REDACTED_AWS_ACCESS_KEY],[REDACTED_AWS_SECRET_KEY]\n[REDACTED_GCP_HMAC_ACCESS_ID],[REDACTED_GCP_HMAC_SECRET]\n');
  const tested = new Set([...CASES.map(([kind]) => kind), 'GCP_HMAC_SECRET']);
  assert.deepEqual(KINDS.filter((kind) => !tested.has(kind)), []);
});

test('ordinary text and placeholders stay as they are', () => {
  for (const text of [
    'Authorization: Bearer $TOKEN', 'Authorization: Bearer <token>', 'Authorization: Bearer ${TOKEN}', 'The Authorization: header is missing', 'Authorization: Bearer [redacted]',
    'password=$DB_PASSWORD', 'password: "{{ password }}"', 'password=********', 'login(user, password=password)', 'const token = request.headers["x"]', 'token = getToken1(user)', 'password: string;',
    '"password": "Enter your password"', 'secret: /run/secrets/db', 'secret = "arn:aws:secretsmanager:eu-west-1:111122223333:secret:x"', 'PWD=/home/anna1',
    'total_tokens=84852', '{"max_tokens": 4096000}', 'Basic knowledge and Basic research1', 'The bearer authentication2 scheme is described elsewhere', 'AWS role AROAEXAMPLEID123456789', 'arn:aws:iam::111122223333:role/x',
    `commit ${hex(40)}`, `sha256:${hex(64)}`, '3f2504e0-4f89-41d3-9a0c-0305e82c3301', 'http://localhost:8080/a@b', 'https://a.example/?sig=short', 'ask-about-the-next-steps-please-and-thank-you',
    pem('PUBLIC KEY', `\n${mixed(64)}\n`), pem('CERTIFICATE', `\n${mixed(64)}\n`), 'WWW-Authenticate: Digest realm="x", nonce="abc123"', 'WWW-Authenticate: Bearer realm="api"', 'Cookie: theme=dark-mode; lang=english',
  ]) assert.equal(redact(text).text, text);
});

test('a second run changes nothing', () => {
  for (const [, before, secret, after] of CASES) {
    const once = redact(before + secret + after).text;
    assert.deepEqual(redact(once), { text: once, findings: [] });
  }
});

test('overlapping findings leave no remainder', () => {
  assert.equal(redact(`password="${aws}-and-more"`).text, 'password="[REDACTED_AWS_ACCESS_KEY]"');
});

test('lines are counted in the original file, and findings never hold the secret', () => {
  const { findings } = redact(`one\n${aws}\n-----BEGIN PRIVATE KEY-----\n${pemBody}\n-----END PRIVATE KEY-----\n\n${jwt}\n`);
  assert.deepEqual(findings, [{ kind: 'AWS_ACCESS_KEY', line: 2 }, { kind: 'PRIVATE_KEY', line: 4 }, { kind: 'JWT_TOKEN', line: 10 }]);
});

test('hostile input does not stall it', () => {
  const started = Date.now();
  for (const unit of ['a', 'A', '"', '\\', '\n', 'a.', 'eyJ', '-----BEGIN PRIVATE KEY-----', 'password=', 'Authorization: ', 'curl ', 'http://a:', 'cookie: a=', 'digest ', '\\n', 'PuTTY-User-Key-File-2 ']) redact(unit.repeat(100000 / unit.length));
  assert.ok(Date.now() - started < 15000, `${Date.now() - started} ms`);
});

test('reports still build after redaction, and building never redacts', () => {
  for (const { name, source, file } of loadCases().filter((item) => item.file)) {
    const { text } = redact(source);
    assert.deepEqual([name, build(text, { file }).messages], [name, '']);
  }
  const { html } = build(`# A\n\n\`\`\`block:payload\n${JSON.stringify({ id: 'p', items: [{ text: `key ${aws}` }] })}\n\`\`\`\n`);
  assert.ok(JSON.stringify(embedded(html)).includes(aws));
  assert.match(readFileSync(new URL('src/build.mjs', SKILL), 'utf8'), /^(?![\s\S]*redact)/);
});

test('the command: in place, to another file, dry run, several files and mistakes', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'offline-report-redact-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = (name, content) => {
    writeFileSync(path.join(dir, name), content);
    return path.join(dir, name);
  };
  const run = (...argv) => {
    let out = '';
    const write = (text) => (out += text);
    const code = main(['redact', ...argv], { stdout: { write }, stderr: { write } });
    assert.ok(!out.includes(aws) && !out.includes(jwt), 'secrets are never printed');
    return { code, out };
  };
  const log = file('a.log', `GET /\r\nkey=${aws}\r\n`);
  chmodSync(log, 0o600);
  assert.match(run(log, '--dry-run').out, /a\.log:2 {2}AWS_ACCESS_KEY\n.*would replace 1 secret\n/);
  assert.ok(readFileSync(log, 'utf8').includes(aws));
  const copy = path.join(dir, 'out/copy.log');
  assert.equal(run(log, '-o', copy).code, 0);
  assert.ok(readFileSync(log, 'utf8').includes(aws));
  assert.equal(readFileSync(copy, 'utf8'), 'GET /\r\nkey=[REDACTED_AWS_ACCESS_KEY]\r\n');
  const other = file('b.json', JSON.stringify({ token: jwt }));
  const missing = path.join(dir, 'none');
  assert.equal(run(log, missing).code, 2);
  assert.ok(readFileSync(log, 'utf8').includes(aws), 'one wrong name leaves all files alone');
  assert.equal(run(log, other).code, 0);
  assert.equal(readFileSync(log, 'utf8'), readFileSync(copy, 'utf8'));
  if (process.platform !== 'win32') assert.equal(statSync(log).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(other, 'utf8')), { token: '[REDACTED_JWT_TOKEN]' });
  assert.match(run(log).out, /no known secrets/);

  const latin = file('latin.txt', Buffer.concat([Buffer.from([0xe9, 0x20]), Buffer.from(aws)]));
  run(latin);
  assert.deepEqual(readFileSync(latin), Buffer.concat([Buffer.from([0xe9, 0x20]), Buffer.from('[REDACTED_AWS_ACCESS_KEY]')]));
  const wide = file('wide.txt', Buffer.from(aws, 'utf16le'));
  assert.equal(run(wide).code, 1);
  assert.deepEqual(readFileSync(wide), Buffer.from(aws, 'utf16le'));
  const built = file('report.html', build('# A\n').html);
  assert.match(run(built).out, /built report/);
  assert.equal(run().code, 2);
  assert.equal(run(log, other, '-o', copy).code, 2);
});

test('build warns per file and type, and neither changes nor blocks anything', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'offline-report-warn-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const report = path.join(dir, 'report.md');
  const log = `id,line\n${Array.from({ length: 500 }, (_, i) => `${i},key ${aws}`).join('\n')}\n500,${jwt}\n`;
  writeFileSync(path.join(dir, 'log.csv'), log);
  writeFileSync(path.join(dir, 'sum.csv'), `id,n,key\n1,2,${aws}\n`);
  writeFileSync(path.join(dir, 'unused.csv'), `id,key\n1,${aws}\n`);
  const source = (key) => `---\ntitle: T\n---\n# A\n\nUses ${key} and {{sum | sum:n}}.\n\n\`\`\`block:table\n{ "id": "t", "data": "log" }\n\`\`\`\n\n\`\`\`block:table\n{ "id": "u", "data": "again" }\n\`\`\`\n\n`
    + ['log src=log.csv', 'again src=log.csv', 'sum src=sum.csv'].map((info) => `\`\`\`dataset id=${info}\n\`\`\`\n`).join('\n');
  const run = (...argv) => {
    let out = '';
    let err = '';
    const code = main(argv, { stdout: { write: (text) => (out += text) }, stderr: { write: (text) => (err += text) } });
    assert.ok(!(out + err).includes(aws));
    return { code, out, err };
  };
  writeFileSync(report, source(aws));
  const strict = run('build', report, '--strict');
  assert.equal(strict.code, 0);
  assert.deepEqual(strict.err.split('\n').slice(0, 2), [
    `warning  ${report}  possible credentials: 1 AWS_ACCESS_KEY`,
    // Embedded twice, reported once. The sums are computed at build time, so sum.csv is not in the report.
    `warning  ${path.join(dir, 'log.csv')}  possible credentials: 500 AWS_ACCESS_KEY, 1 JWT_TOKEN`,
  ]);
  assert.equal(strict.err.trim().split('\n').length, 3, 'short, however many there are');
  assert.match(strict.out, /possible credentials\)/);
  assert.ok(readFileSync(path.join(dir, 'report.html'), 'utf8').includes(aws));
  assert.equal(readFileSync(path.join(dir, 'log.csv'), 'utf8'), log);
  assert.deepEqual(JSON.parse(run('build', report, '--json').out).credentials, [
    { file: report, types: { AWS_ACCESS_KEY: 1 } }, { file: path.join(dir, 'log.csv'), types: { AWS_ACCESS_KEY: 500, JWT_TOKEN: 1 } },
  ]);
  assert.equal(run('validate', report).err, '');

  run('redact', report, path.join(dir, 'log.csv'));
  const clean = run('build', report);
  assert.equal(clean.err, '');
  assert.doesNotMatch(clean.out, /credentials/);
});
