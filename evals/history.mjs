// Stores eval runs in one JSON file, one run per line so that a saved run is a one-line diff.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { METRICS } from './measure.mjs';

export const KEEP = 30;

export function readHistory(file) {
  if (!existsSync(file)) return [];
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON (${error.message}); repair or delete it`);
  }
  if (data.version !== 1 || !Array.isArray(data.runs)) throw new Error(`${file} is not an eval history`);
  return data.runs;
}

export function writeHistory(file, runs) {
  const text = `{"version":1,"runs":[${runs.length ? `\n${runs.map((run) => JSON.stringify(run)).join(',\n')}\n` : ''}]}\n`;
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/** Splits runs into kept and dropped. Labelled runs are kept unless `labelled` is set. */
export function prune(runs, { keep, before, labelled = false }) {
  const pinned = (run) => run.label && !labelled;
  const counted = runs.filter((run) => !pinned(run));
  const recent = new Set(keep === undefined ? counted : keep === 0 ? [] : counted.slice(-keep));
  const stays = (run) => pinned(run) || (recent.has(run) && !(before && run.time < before));
  return { kept: runs.filter(stays), dropped: runs.filter((run) => !stays(run)) };
}

export function findRun(runs, wanted) {
  const last = runs.length ? runs.at(-1) : undefined;
  if (wanted === 'last') return last;
  return runs.find((run) => run.id === wanted) ?? runs.findLast((run) => run.label === wanted);
}

export const sameMachine = (a, b) => ['cpu', 'cores', 'platform', 'node'].every((key) => a.machine[key] === b.machine[key]);

/** Every metric of `run` with its earlier value and a verdict: same, better, worse, or null if not comparable. Without `earlierTimed`, times are not compared. */
export function compare(run, earlier, earlierTimed) {
  const rows = [];
  for (const section of ['cases', 'skill']) {
    for (const [name, now] of Object.entries(run[section] ?? {})) {
      for (const [metric, rule] of Object.entries(METRICS)) {
        if (now[metric] === undefined) continue;
        const base = (rule.timed ? earlierTimed : earlier)?.[section]?.[name];
        const row = { name, metric, now: now[metric], before: base?.[metric], verdict: null, changedInput: Boolean(base) && base.input !== now.input };
        if (row.before !== undefined && !row.changedInput) {
          const delta = row.now - row.before;
          const big = Math.abs(delta) > rule.absolute && Math.abs(delta) > rule.ratio * row.before;
          row.verdict = !big ? 'same' : delta > 0 ? 'worse' : 'better';
        }
        rows.push(row);
      }
    }
  }
  return rows;
}
