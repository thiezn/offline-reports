// Runs the real command in a throwaway home directory.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSkill, setup, system, uninstall } from '../skills/offline-report/src/install.mjs';
import { VERSION } from '../skills/offline-report/src/version.mjs';

const SKILL = fileURLToPath(new URL('../skills/offline-report/', import.meta.url));
const BIN = path.join(SKILL, 'bin/offline-report.mjs');
// The file that setup extends for bash: new terminals on macOS start login shells, which do not read .bashrc.
const STARTUP = process.platform === 'darwin' ? '.bash_profile' : '.bashrc';
const posix = { skip: process.platform === 'win32' ? 'POSIX shells only' : false };

function sandbox(t, { shell = '/bin/bash', bin = BIN } = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'offline report ')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = { HOME: home, USERPROFILE: home, SHELL: shell, PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
  // Lets a coverage run count what the command does in its own process.
  if (process.env.NODE_V8_COVERAGE) env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [bin, ...args], { env, encoding: 'utf8', cwd: home });
    return { code: status, out: stdout, err: stderr };
  };
  return { home, env, run, skill: path.join(home, '.agents/skills/offline-report') };
}

test('after setup, a new shell finds the command and it works', posix, (t) => {
  const { home, env, run } = sandbox(t);
  writeFileSync(path.join(home, STARTUP), 'export KEEP=1');
  assert.equal(run('setup').code, 0);
  const found = execFileSync('bash', ['--rcfile', path.join(home, STARTUP), '-ic', 'command -v offline-report && offline-report --version && echo $KEEP'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.equal(found, `${home}/.local/bin/offline-report\n${VERSION}\n1\n`);

  const before = readFileSync(path.join(home, STARTUP), 'utf8');
  assert.equal(run('setup').code, 0);
  assert.equal(readFileSync(path.join(home, STARTUP), 'utf8'), before, 'a second run adds nothing');

  assert.equal(run('uninstall').code, 0);
  assert.equal(readFileSync(path.join(home, STARTUP), 'utf8'), 'export KEEP=1\n');
  assert.ok(!existsSync(path.join(home, '.local/bin/offline-report')));
  assert.match(run('uninstall').out, /nothing to remove/);
});

test('the install steps in the README work, in any folder', posix, (t) => {
  const { home, env } = sandbox(t);
  const root = fileURLToPath(new URL('../', import.meta.url));
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const install = readme.slice(readme.indexOf('## Install'), readme.indexOf('### Add the skill'));
  const steps = [...install.matchAll(/^ *```sh\n([\s\S]*?)^ *```/gm)].map((match) => match[1].replace(/^ +/gm, ''));
  assert.equal(steps.length, 3);
  assert.doesNotMatch(steps.join(''), /~/, 'the reader chooses the folder');
  // Stands in for the download: the files of this working copy.
  const clone = `mkdir offline-reports && cp -R ${['bin', 'skills', 'package.json'].map((name) => `"${path.join(root, name)}"`).join(' ')} offline-reports`;
  assert.match(steps[0], /^git clone https:\S+\/offline-reports\.git$/m);
  const folder = path.join(home, 'my tools');
  mkdirSync(folder);
  execFileSync('bash', ['-ec', steps[0].replace(/^git clone .*$/m, () => clone) + steps[1]], { env, cwd: folder, stdio: 'pipe' });
  const help = execFileSync('bash', ['--rcfile', path.join(home, STARTUP), '-ic', steps[2]], { env, cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(help, /Usage: offline-report/);
  assert.equal(realpathSync(path.join(home, '.local/bin/offline-report')), path.join(folder, 'offline-reports/skills/offline-report/bin/offline-report.mjs'));
});

test('setup picks the startup file of each shell', posix, (t) => {
  for (const [shell, file] of [['/bin/zsh', '.zshrc'], ['/usr/bin/fish', '.config/fish/config.fish'], ['/bin/dash', '.profile']]) {
    const { home, run } = sandbox(t, { shell });
    assert.equal(run('setup').code, 0);
    assert.match(readFileSync(path.join(home, file), 'utf8'), /\.local\/bin/, shell);
  }
  const { home, env } = sandbox(t);
  writeFileSync(path.join(home, '.profile'), '');
  setup(system({ home, env, platform: 'darwin' }));
  assert.match(readFileSync(path.join(home, '.profile'), 'utf8'), /\.local\/bin/, 'macOS bash keeps using an existing .profile');
});

test('setup respects PATH, --no-modify-path, --dry-run and files it did not make', posix, (t) => {
  const { home, env, run } = sandbox(t);
  run('setup', '--dry-run');
  assert.deepEqual(readdirSync(home), []);
  assert.match(run('setup', '--no-modify-path').out, new RegExp(`add this to .*/\\${STARTUP}:`));
  assert.ok(!existsSync(path.join(home, STARTUP)));
  env.PATH += `:${home}/.local/bin`;
  assert.match(run('setup').out, /already on PATH/);
  assert.ok(!existsSync(path.join(home, STARTUP)));

  const command = path.join(home, '.local/bin/offline-report');
  rmSync(command);
  writeFileSync(command, 'mine');
  assert.equal(run('setup').code, 1);
  run('uninstall');
  assert.equal(readFileSync(command, 'utf8'), 'mine');
  assert.equal(run('setup', '--force').code, 0);

  // A clone that was moved leaves a dangling link, which setup repairs.
  rmSync(command);
  symlinkSync(path.join(home, 'gone/offline-report.mjs'), command);
  assert.equal(run('setup').code, 0);
  assert.equal(realpathSync(command), realpathSync(BIN));
});

test('on Windows, setup writes a launcher and explains PATH', (t) => {
  const { home } = sandbox(t);
  const at = system({ home, env: { Path: 'C:\\Windows' }, platform: 'win32' });
  assert.match(setup(at).join('\n'), /Add this folder to PATH/);
  const text = readFileSync(at.launcher, 'utf8');
  assert.ok(text.startsWith('@echo off\r\n') && text.includes(`node "${at.target}" %*`));
  setup(at);
  uninstall(at);
  assert.ok(!existsSync(at.launcher));
});

test('the installed skill is complete and works on its own', (t) => {
  const { home, run, skill } = sandbox(t);
  assert.equal(run('install-skill').code, 0);
  const list = (dir) => readdirSync(dir, { recursive: true }).filter((name) => name !== '.installed.json').sort();
  assert.deepEqual(list(skill), list(SKILL));
  const bin = path.join(skill, 'bin/offline-report.mjs');
  if (process.platform !== 'win32') assert.ok(statSync(bin).mode & 0o100, 'still executable');
  for (const args of [['init', 'demo'], ['build', 'demo/report.md']]) execFileSync(process.execPath, [bin, ...args], { cwd: home });
  assert.ok(existsSync(path.join(home, 'demo/report.html')));
  const update = spawnSync(process.execPath, [bin, 'update'], { encoding: 'utf8' });
  assert.equal(update.status, 1);
  assert.match(update.stderr, /copy, not a git checkout/);
});

test('install-skill refreshes its own copy and protects everything else', (t) => {
  const { home, run, skill } = sandbox(t);
  run('install-skill');
  writeFileSync(path.join(skill, '.DS_Store'), '');
  assert.match(run('install-skill').out, /updated/);

  appendFileSync(path.join(skill, 'SKILL.md'), 'my notes');
  const refused = run('install-skill');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /local changes/);
  assert.match(run('uninstall').out, /kept/);
  assert.match(readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), /my notes$/);
  assert.equal(run('install-skill', '--force').code, 0);
  assert.doesNotMatch(readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), /my notes$/);
  assert.deepEqual(readdirSync(path.dirname(skill)), ['offline-report'], 'no leftovers');

  const other = path.join(home, 'other');
  mkdirSync(path.join(other, 'offline-report'), { recursive: true });
  writeFileSync(path.join(other, 'offline-report/SKILL.md'), 'someone else');
  assert.equal(run('install-skill', '--dir', other).code, 1);
  assert.equal(readFileSync(path.join(other, 'offline-report/SKILL.md'), 'utf8'), 'someone else');
});

test('install-skill targets: project, directory, and mistakes', (t) => {
  const { home, run } = sandbox(t);
  mkdirSync(path.join(home, 'repo'));
  assert.equal(run('install-skill', '--project', 'repo').code, 0);
  assert.ok(existsSync(path.join(home, 'repo/.agents/skills/offline-report/SKILL.md')));
  assert.ok(!existsSync(path.join(home, 'repo/.claude')), 'no Claude Code here');
  assert.equal(run('install-skill', '--dir', 'agent/skills').code, 0);
  assert.ok(existsSync(path.join(home, 'agent/skills/offline-report/SKILL.md')));
  assert.equal(run('install-skill', '--project', 'nowhere').code, 1);
  assert.equal(run('install-skill', '--project', 'repo', '--dir', 'x').code, 2);
  assert.match(run('install-skill', '--dir', 'dry', '--dry-run').out, /would have installed/);
  assert.ok(!existsSync(path.join(home, 'dry')));
  const at = system({ home, env: {} });
  assert.match(installSkill(at, { project: fileURLToPath(new URL('../', import.meta.url)), version: VERSION })[0], /already is this copy/);
  assert.throws(() => installSkill(at, { dir: path.join(SKILL, 'src'), version: VERSION }), /inside itself/);
});

test('with Claude Code, install-skill links the skill where it looks, and uninstall undoes that', posix, (t) => {
  const { home, run, skill } = sandbox(t);
  const link = path.join(home, '.claude/skills/offline-report');
  mkdirSync(path.join(home, '.claude'));
  run('install-skill', '--dry-run');
  assert.ok(!existsSync(link) && !existsSync(skill));
  assert.match(run('install-skill').out, /installed [^]*linked .* for Claude Code/);
  assert.equal(realpathSync(link), skill);
  assert.doesNotMatch(run('install-skill').out, /linked/, 'the link is already there');
  assert.equal(realpathSync(link), skill);

  // A project can be moved, and the link still works.
  mkdirSync(path.join(home, 'repo'));
  assert.equal(run('install-skill', '--project', 'repo').code, 0);
  renameSync(path.join(home, 'repo'), path.join(home, 'moved'));
  assert.equal(realpathSync(path.join(home, 'moved/.claude/skills/offline-report')), path.join(home, 'moved/.agents/skills/offline-report'));

  assert.equal(run('uninstall').code, 0);
  assert.ok(!lstatSync(link, { throwIfNoEntry: false }) && !existsSync(skill));

  // Before 1.4.0 the copy itself was in the folder of Claude Code.
  const old = () => run('install-skill', '--dir', '.claude/skills');
  old();
  assert.equal(run('install-skill').code, 0);
  assert.equal(realpathSync(link), skill);
  run('uninstall');
  old();
  run('uninstall');
  assert.ok(!existsSync(link));
  old();
  appendFileSync(path.join(link, 'SKILL.md'), 'my notes');
  assert.equal(run('install-skill').code, 1);
  assert.ok(!existsSync(skill), 'a refusal changes nothing');
  assert.match(run('uninstall').out, /kept/);
  assert.match(readFileSync(path.join(link, 'SKILL.md'), 'utf8'), /my notes$/);
  assert.equal(run('install-skill', '--force').code, 0);
  assert.equal(realpathSync(link), skill);
});

test('one skills folder that links to the other stays as it is', posix, (t) => {
  for (const [folder, pointer] of [['.agents', '.claude'], ['.claude', '.agents']]) {
    const { home, run } = sandbox(t);
    mkdirSync(path.join(home, folder, 'skills'), { recursive: true });
    mkdirSync(path.join(home, pointer));
    symlinkSync(path.join(home, folder, 'skills'), path.join(home, pointer, 'skills'));
    for (let i = 0; i < 2; i++) assert.equal(run('install-skill').code, 0);
    assert.ok(existsSync(path.join(home, '.claude/skills/offline-report/SKILL.md')));
    assert.equal(run('uninstall').code, 0);
    assert.deepEqual(readdirSync(path.join(home, folder, 'skills')), []);
  }
});

test('an unwritable place gives a message, not a stack trace', { skip: process.getuid?.() === 0 || process.platform === 'win32' ? 'root can write anywhere' : false }, (t) => {
  const { home, run } = sandbox(t);
  chmodSync(home, 0o500);
  const { code, err } = run('install-skill');
  chmodSync(home, 0o700);
  assert.equal(code, 1);
  assert.doesNotMatch(err, /\n\s+at /);
});

test('update pulls the clone, refreshes the skill, and never discards local work', posix, (t) => {
  const { home } = sandbox(t);
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe', encoding: 'utf8' });
  const origin = path.join(home, 'origin');
  cpSync(SKILL, path.join(origin, 'skills/offline-report'), { recursive: true });
  git(origin, 'init', '-q');
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'one');
  git(home, 'clone', '-q', origin, 'clone');
  const { run, skill } = sandbox(t, { bin: path.join(home, 'clone/skills/offline-report/bin/offline-report.mjs') });
  assert.equal(run('setup').code, 0);
  assert.equal(run('install-skill').code, 0);
  assert.match(run('update').out, /up to date/);

  const release = (version) => {
    writeFileSync(path.join(origin, 'skills/offline-report/src/version.mjs'), `export const VERSION = '${version}';\n`);
    git(origin, 'commit', '-qam', version);
  };
  release('9.0.0');
  const updated = run('update');
  assert.equal(updated.code, 0, updated.err);
  assert.match(updated.out, /version 9\.0\.0/);
  assert.equal(run('--version').out, '9.0.0\n');
  assert.match(readFileSync(path.join(skill, 'src/version.mjs'), 'utf8'), /9\.0\.0/);

  release('9.1.0');
  const edited = path.join(home, 'clone/skills/offline-report/src/version.mjs');
  writeFileSync(edited, '// my work\nexport const VERSION = "mine";\n');
  const refused = run('update');
  assert.equal(refused.code, 1);
  assert.match(readFileSync(edited, 'utf8'), /my work/);
});

test('help: every command explains itself and its options', (t) => {
  const { run } = sandbox(t);
  const overview = run('--help');
  assert.equal(overview.code, 0);
  const commands = [...overview.out.matchAll(/^ {2}([a-z][a-z-]+)/gm)].map((match) => match[1]);
  assert.deepEqual(commands, ['init', 'build', 'validate', 'redact', 'schema', 'example', 'setup', 'install-skill', 'update', 'uninstall']);
  for (const command of commands) {
    const { code, out } = run(command, '--help');
    assert.equal(code, 0, command);
    assert.equal(run('help', command).out, out);
    assert.match(out, new RegExp(`Usage: offline-report ${command}`));
    assert.match(out, /Examples:\n {2}offline-report/);
    for (const line of out.split('\n')) assert.ok(line.length <= 80, `${command}: ${line}`);
  }
  assert.ok(lstatSync(BIN).isFile());
  assert.match(run('validate', 'x.md', '--strct').err, /"validate" has no option "--strct"\. Did you mean "--strict"/);
  assert.equal(run('validate', 'x.md', '--watch').code, 2);
});
