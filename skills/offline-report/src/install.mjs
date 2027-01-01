import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Problems the user can solve; shown without a stack trace. */
export class InstallError extends Error {}

const SKILL = 'offline-report';
const RECEIPT = '.installed.json';
const BEGIN = '# >>> offline-report >>>';
const END = '# <<< offline-report <<<';
export const SOURCE = realpathSync(fileURLToPath(new URL('..', import.meta.url)));

/** Where things go. Tests pass their own home directory and environment. */
export function system({ home = os.homedir(), env = process.env, platform = process.platform, source = SOURCE } = {}) {
  const windows = platform === 'win32';
  const binDir = path.join(home, '.local', 'bin');
  return {
    home, env, windows, source, binDir, platform,
    launcher: path.join(binDir, windows ? `${SKILL}.cmd` : SKILL),
    claudeDir: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    target: path.join(source, 'bin', 'offline-report.mjs'),
  };
}

const present = (file) => lstatSync(file, { throwIfNoEntry: false }) !== undefined;
const real = (file) => (existsSync(file) ? realpathSync(file) : path.resolve(file));

/* ------------------------------------------------------------------ PATH */

function onPath({ binDir, env, windows }) {
  const value = env.PATH ?? env.Path ?? '';
  return value.split(windows ? ';' : ':').some((entry) => entry && real(entry) === real(binDir));
}

/** The startup file of the user's shell, and the lines that extend PATH in it. */
function profile({ home, env, platform }) {
  const shell = path.basename(env.SHELL ?? '');
  const posix = 'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac';
  if (shell === 'fish') return { file: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'fish', 'config.fish'), line: 'contains $HOME/.local/bin $PATH; or set -gx PATH $HOME/.local/bin $PATH' };
  if (shell === 'zsh') return { file: path.join(env.ZDOTDIR || home, '.zshrc'), line: posix };
  if (shell === 'bash' && platform !== 'darwin') return { file: path.join(home, '.bashrc'), line: posix };
  if (shell === 'bash') {
    // Login shells read only the first of these that exists, so a new .bash_profile could hide a .profile.
    const names = ['.bash_profile', '.bash_login', '.profile'].map((name) => path.join(home, name));
    return { file: names.find((file) => existsSync(file)) ?? names[0], line: posix };
  }
  return { file: path.join(home, '.profile'), line: posix };
}

const launcherText = ({ target }) => `@echo off\r\nrem offline-report launcher\r\nnode "${target}" %*\r\n`;

/** Is the existing launcher one that this tool made? */
function ownLauncher({ launcher, windows }) {
  if (windows) return readFileSync(launcher, 'utf8').includes('rem offline-report launcher');
  if (!lstatSync(launcher).isSymbolicLink()) return false;
  return path.basename(readlinkSync(launcher)) === 'offline-report.mjs';
}

/** Puts the command on PATH. Returns the lines to print. */
export function setup(at, { force = false, dryRun = false, modifyPath = true } = {}) {
  const done = [];
  if (present(at.launcher) && !ownLauncher(at) && !force) {
    throw new InstallError(`${at.launcher} exists and was not made by offline-report; use --force to replace it`);
  }
  if (!dryRun) {
    mkdirSync(at.binDir, { recursive: true });
    rmSync(at.launcher, { force: true });
    if (at.windows) writeFileSync(at.launcher, launcherText(at));
    else symlinkSync(at.target, at.launcher);
  }
  done.push(`${dryRun ? 'would link' : 'linked'} ${at.launcher} -> ${at.target}`);

  if (onPath(at)) done.push(`${at.binDir} is already on PATH`);
  else if (at.windows) {
    done.push(`Add this folder to PATH yourself, under Settings > "Edit environment variables for your account":\n  ${at.binDir}`);
  } else {
    const { file, line } = profile(at);
    const block = `${BEGIN}\n${line}\n${END}\n`;
    if (!modifyPath) done.push(`${at.binDir} is not on PATH; add this to ${file}:\n  ${line}`);
    else if (existsSync(file) && readFileSync(file, 'utf8').includes(BEGIN)) done.push(`${file} already adds it to PATH; open a new terminal to use the command`);
    else {
      if (!dryRun) {
        mkdirSync(path.dirname(file), { recursive: true });
        const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
        appendFileSync(file, `${before && !before.endsWith('\n') ? '\n' : ''}${block}`);
      }
      done.push(`${dryRun ? 'would add' : 'added'} ${at.binDir} to PATH in ${file}; open a new terminal to use the command`);
    }
  }
  return done;
}

/* ----------------------------------------------------------------- skill */

const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== RECEIPT && entry.name !== '.DS_Store')
  .map((entry) => path.relative(dir, path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/')).sort();

function fingerprint(dir) {
  const hash = createHash('sha256');
  for (const name of filesIn(dir)) hash.update(`${name}\0`).update(readFileSync(path.join(dir, name))).update('\0');
  return hash.digest('hex');
}

const receiptOf = (dir) => {
  try {
    return JSON.parse(readFileSync(path.join(dir, RECEIPT), 'utf8'));
  } catch {
    return null;
  }
};

/** The shared folder that most agents read, and the place where Claude Code looks instead. */
function skillPlaces(at, { project, dir } = {}) {
  if (dir !== undefined) return { target: path.resolve(dir, SKILL) };
  const claudeDir = project === undefined ? at.claudeDir : path.resolve(project, '.claude');
  const usesClaude = existsSync(at.claudeDir) || existsSync(claudeDir);
  return {
    target: path.resolve(project ?? at.home, '.agents', 'skills', SKILL),
    ...(usesClaude && { link: path.join(claudeDir, 'skills', SKILL) }),
  };
}

const pointsAt = (link, target) => lstatSync(link).isSymbolicLink() && real(path.resolve(real(path.dirname(link)), readlinkSync(link))) === real(target);

/** Refuses to replace anything but an unchanged copy made by this tool. Returns whether there is one. */
function checkReplaceable(target, force) {
  if (!present(target)) return false;
  const receipt = receiptOf(target);
  if (force) return receipt !== null;
  if (!receipt) throw new InstallError(`${target} exists and was not installed by this tool; use --force to replace it`);
  if (fingerprint(target) !== receipt.sha256) throw new InstallError(`${target} has local changes; use --force to overwrite them`);
  return true;
}

/** Copies the skill, and links to the copy for Claude Code. Existing files are replaced only if they are ours and unchanged, unless forced. */
export function installSkill(at, { project, dir, force = false, dryRun = false, version } = {}) {
  if (project !== undefined && !existsSync(project)) throw new InstallError(`no such directory: ${project}`);
  const { target, link } = skillPlaces(at, { project, dir });
  if (real(path.dirname(target)).startsWith(`${at.source}${path.sep}`)) throw new InstallError('the skill cannot be installed inside itself');
  const isSource = present(target) && real(target) === at.source;
  // Nothing to link if one skills folder is a link to the other.
  const needsLink = link && real(path.dirname(link)) !== real(path.dirname(target)) && !(present(link) && (pointsAt(link, target) || real(link) === at.source));
  // Check both places first, so that a refusal changes nothing.
  const replaces = !isSource && checkReplaceable(target, force);
  if (needsLink) checkReplaceable(link, force);

  const done = [];
  if (isSource) done.push(`${target} already is this copy of the skill`);
  else if (dryRun) done.push(`would have ${replaces ? 'updated' : 'installed'} ${target}`);
  else {
    copySkill(at, target, version);
    done.push(`${replaces ? 'updated' : 'installed'} ${target} (version ${version})`);
  }
  if (needsLink) {
    if (!dryRun) {
      mkdirSync(path.dirname(link), { recursive: true });
      rmSync(link, { recursive: true, force: true });
      // A relative link keeps working when a project is moved or cloned. Windows junctions have to be absolute.
      if (at.windows) symlinkSync(target, link, 'junction');
      else symlinkSync(path.relative(real(path.dirname(link)), real(target)), link);
    }
    done.push(`${dryRun ? 'would have linked' : 'linked'} ${link} to it, for Claude Code`);
  }
  return done;
}

function copySkill(at, target, version) {
  // Build the copy next to the target, so that a failure never leaves half a skill.
  mkdirSync(path.dirname(target), { recursive: true });
  const staging = mkdtempSync(path.join(path.dirname(target), `.${SKILL}-`));
  try {
    for (const name of filesIn(at.source)) cpSync(path.join(at.source, name), path.join(staging, name));
    writeFileSync(path.join(staging, RECEIPT), `${JSON.stringify({ version, sha256: fingerprint(staging) }, null, 2)}\n`);
    rmSync(target, { recursive: true, force: true });
    renameSync(staging, target);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

/* ---------------------------------------------------------------- update */

/** Fetches the newest source. The caller then refreshes installed copies with the new code. */
export function pull(at, { stdio = 'inherit' } = {}) {
  const git = (...args) => execFileSync('git', ['-C', at.source, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let before;
  try {
    before = git('rev-parse', 'HEAD');
    git('ls-files', '--error-unmatch', 'SKILL.md');
  } catch {
    throw new InstallError(`${at.source} is a copy, not a git checkout, so it cannot fetch updates. Run "offline-report update" from the cloned repository.`);
  }
  try {
    execFileSync('git', ['-C', at.source, 'pull', '--ff-only'], { stdio });
  } catch {
    throw new InstallError('git could not update the checkout; nothing was changed. Its message above says why.');
  }
  return { before, after: git('rev-parse', 'HEAD') };
}

export const hasInstalledSkill = (at) => Object.values(skillPlaces(at)).some((place) => receiptOf(place) !== null);

/* ------------------------------------------------------------- uninstall */

export function uninstall(at, { force = false, dryRun = false } = {}) {
  const done = [];
  const verb = dryRun ? 'would remove' : 'removed';
  const { target, link } = skillPlaces(at);
  const removable = (place) => {
    const receipt = receiptOf(place);
    if (!receipt) done.push(`kept ${place}: not installed by this tool`);
    else if (!force && fingerprint(place) !== receipt.sha256) done.push(`kept ${place}: it has local changes; use --force to remove it`);
    else return true;
    return false;
  };
  const linked = link && present(link) && pointsAt(link, target);
  const places = present(target) && removable(target) ? [...(linked ? [link] : []), target] : [];
  // Versions before 1.4.0 put a copy in the folder of Claude Code.
  if (link && present(link) && !linked && real(link) !== real(target) && removable(link)) places.push(link);
  for (const place of places) {
    if (!dryRun) rmSync(place, { recursive: true });
    done.push(`${verb} ${place}`);
  }
  if (present(at.launcher) && ownLauncher(at)) {
    if (!dryRun) rmSync(at.launcher);
    done.push(`${verb} ${at.launcher}`);
  }
  if (!at.windows) {
    const { file } = profile(at);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const [start, end] = [text.indexOf(BEGIN), text.indexOf(END)];
    if (start >= 0 && end > start) {
      if (!dryRun) writeFileSync(file, text.slice(0, start) + text.slice(end + END.length).replace(/^\n/, ''));
      done.push(`${verb} the PATH lines from ${file}`);
    }
  }
  return done.length ? done : ['nothing to remove'];
}
