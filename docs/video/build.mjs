#!/usr/bin/env node
// Records the demo video from the real example reports: node docs/video/build.mjs [--preview]
// Every frame is drawn at an exact time, so the result does not depend on the speed of the computer.
// Needs Playwright with Chromium, and ffmpeg. --preview only writes one contact sheet, out of the repository.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, HOW_TO_INSTALL } from '../../scripts/chromium.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = path.join(ROOT, 'docs/offline-report-demo.mp4');
const FPS = 30;
const LENS = { width: 1016, height: 720, left: 32, top: 312 };
const report = (name) => path.join(ROOT, 'examples', name, 'report.html');
const step = (block) => `#${block} button[aria-label="Next step"]`;

const edge = (id) => `#blast-graph .edge[data-id="${id}"]`;
const message = '#ssrf-sequence [data-id="imds-ok"]';

/* `look` moves the camera to an element, `point` moves the cursor there, `click` and `type` operate the report. */
const SCENES = [
  {
    scene: 'problem', length: 3.6, file: 'ssrf-breach', block: 'blast-graph', start: { look: '#blast-graph .graph', width: 690 }, actions: [],
  },
  { scene: 'ask', length: 4 },
  {
    scene: 'replay', length: 6.8, file: 'ssrf-breach', block: 'blast-graph', caption: 'Replay an incident,<br><b>step by step</b>', start: { look: '#blast-graph .player', width: 690 },
    actions: [
      { t: 0.15, point: step('blast-graph') },
      ...['creds', 'secrets', 'open', 'dump', 'assume', 'kill'].flatMap((id, i) => [
        { t: 0.8 + i, click: step('blast-graph') }, { t: 0.85 + i, look: edge(`e-${id}`), width: 570, middle: true, over: 0.6 },
      ]),
    ],
  },
  {
    scene: 'evidence', length: 3.5, file: 'ssrf-breach', block: 'ssrf-sequence', caption: 'Click anything.<br><b>See the raw evidence.</b>', start: { look: message, width: 470, middle: true },
    actions: [{ t: 0.1, point: message }, { t: 0.8, click: message }, { t: 1.3, look: '#ssrf-sequence .inspector > :last-child', width: 440 }],
  },
  {
    scene: 'search', length: 3.2, file: 'ssrf-breach', block: 'cloudtrail-table', caption: 'Search and filter<br><b>every row</b>', start: { look: '#cloudtrail-table .table', width: 655, left: true },
    actions: [{ t: 0.1, point: '#cloudtrail-table input[type=search]' }, { t: 0.8, click: '#cloudtrail-table input[type=search]' }, { t: 1.0, type: 'denied', every: 0.12 }],
  },
  {
    scene: 'charts', length: 3.2, file: 'evolution-run', block: 'progress', caption: 'Charts you can<br><b>explore</b>', start: { look: '#progress .block-body', width: 640 },
    actions: [{ t: 0.1, point: '#progress .chart-plot svg', offset: [0.25, 0.6], hover: true }, { t: 0.8, point: '#progress .chart-plot svg', offset: [0.6, 0.6], over: 2, hover: true }],
  },
  { scene: 'offline', length: 2.7 },
  { scene: 'end', length: 2.8 },
];

const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const mix = (from, to, p) => Object.fromEntries(Object.keys(to).map((key) => [key, from[key] + (to[key] - from[key]) * p]));

/** Draws one scene and hands each frame to `save`. */
async function record(browser, shot, size, times, save) {
  const context = await browser.newContext({ viewport: { width: 1080, height: 1080 }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.clock.install({ time: 0 });
  await page.goto(pathToFileURL(path.join(ROOT, 'docs/video/stage.html')).href);
  const draw = (state) => page.evaluate((value) => draw(value), { scene: shot.scene, length: shot.length, caption: shot.caption, size, ...state });
  let frame;
  let view;
  let box;
  if (shot.file) {
    const width = shot.page ?? 720;
    await page.evaluate(([src, w]) => { document.getElementById('window').hidden = false; Object.assign(document.getElementById('report'), { src }).style.cssText = `width:${w}px;height:1000px`; }, [`${pathToFileURL(report(shot.file)).href}#${shot.block}`, width]);
    frame = page.frames()[1] ?? await page.waitForEvent('frameattached');
    await frame.waitForSelector(`#${shot.block} .block-body > *`, { timeout: 10_000 });
    // A tall frame, so that the camera can look anywhere without scrolling.
    await page.evaluate((height) => { document.getElementById('report').style.height = `${height}px`; }, 2600);
    await page.clock.runFor(1500);
    await frame.evaluate((id) => { document.activeElement?.blur(); document.documentElement.style.scrollBehavior = 'auto'; document.getElementById(id).scrollIntoView(); }, shot.block);
    box = (selector) => frame.evaluate(([query, block]) => {
      const found = [...document.querySelectorAll(query)].find((element) => element.getClientRects().length);
      if (!found) throw new Error(`nothing matches ${query}`);
      const { x, y, width: w, height: h } = found.getBoundingClientRect();
      // Relative to the block, because the report may scroll by itself.
      const origin = document.getElementById(block).getBoundingClientRect();
      return { x: x - origin.x, y: y - origin.y, w, h };
    }, [selector, shot.block]);
  }
  const origin = () => frame.evaluate((id) => {
    const { x, y } = document.getElementById(id).getBoundingClientRect();
    return { x, y };
  }, shot.block);
  const aim = async ({ look, width, middle, left }) => {
    const target = await box(look);
    const zoom = LENS.width / width;
    return { x: left ? target.x - 8 : target.x + target.w / 2 - width / 2, y: middle ? target.y + target.h / 2 - LENS.height / zoom / 2 : target.y - 12, zoom };
  };
  let move;
  let travel;
  let cursor;
  if (shot.start) view = await aim(shot.start);
  const onScreen = async (selector, offset = [0.5, 0.5]) => {
    const target = await box(selector);
    return { px: target.x + target.w * offset[0], py: target.y + target.h * offset[1] };
  };
  const queue = (shot.actions ?? []).flatMap((action) => (action.type ? [...action.type].map((key, i) => ({ t: action.t + i * action.every, key })) : [action]));
  let now = 0;
  for (let n = 0; n < Math.round(shot.length * FPS); n++) {
    const t = n / FPS;
    while (queue.length && queue[0].t <= t + 1e-6) {
      const action = queue.shift();
      if (action.look) move = { from: view, to: action, start: t, length: action.over ?? 0.7 };
      if (action.point) {
        const to = await onScreen(action.point, action.offset);
        const from = cursor ?? { px: view.x + 0.75 * LENS.width / view.zoom, py: view.y + 0.85 * LENS.height / view.zoom };
        travel = { from: { px: from.px, py: from.py }, to, start: t, length: action.over ?? 0.55, hover: action.hover };
        cursor = { ...from, clicked: -1 };
      }
      if (action.click) {
        await frame.evaluate((query) => [...document.querySelectorAll(query)].find((element) => element.getClientRects().length).dispatchEvent(new MouseEvent('click', { bubbles: true })), action.click);
        if (/input/.test(action.click)) await frame.focus(action.click);
        if (cursor) cursor.clicked = t;
      }
      if (action.key) await page.keyboard.type(action.key);
    }
    // Aim again for every frame, because a diagram may be moving by itself.
    if (move) view = mix(move.from, await aim(move.to), ease(Math.min(1, (t - move.start) / move.length)));
    if (travel) {
      Object.assign(cursor, mix(travel.from, travel.to, ease(Math.min(1, (t - travel.start) / travel.length))));
      if (travel.hover) {
        await frame.evaluate(({ px, py }) => document.elementFromPoint(px, py)?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: px, clientY: py, pointerType: 'mouse' })), await origin().then(({ x, y }) => ({ px: cursor.px + x, py: cursor.py + y })));
      }
    }
    // Advance timers, and then every running transition, to exactly this frame.
    const elapsed = Math.round(t * 1000) - now;
    now += elapsed;
    if (elapsed) await page.clock.runFor(elapsed);
    await frame?.evaluate((ms) => {
      for (const animation of document.getAnimations()) {
        animation.pause();
        const next = Number(animation.currentTime) + ms;
        if (next >= Number(animation.effect.getComputedTiming().endTime)) animation.finish();
        else animation.currentTime = next;
      }
    }, elapsed);
    if (!times || times.some((time) => Math.round(time * FPS) === n)) {
      const at = frame && await origin();
      await draw({ t, view: view && { x: view.x + at.x, y: view.y + at.y, zoom: view.zoom }, cursor: cursor && { x: LENS.left + (cursor.px - view.x) * view.zoom, y: LENS.top + (cursor.py - view.y) * view.zoom, clicked: cursor.clicked } });
      await save(await page.screenshot({ type: 'png' }), n);
    }
  }
  await context.close();
}

const run = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });

if (!chromium) {
  console.error(`Playwright is missing: ${HOW_TO_INSTALL}`);
  process.exit(1);
}
const preview = process.argv.includes('--preview');
const only = process.argv.slice(2).filter((value) => !value.startsWith('--'));
const work = mkdtempSync(path.join(tmpdir(), 'offline-report-video-'));
const size = Math.ceil(statSync(report('ssrf-breach')).size / 1024);
const length = SCENES.reduce((sum, shot) => sum + shot.length, 0);
if (length > 30) throw new Error(`the video would take ${length} s; the limit is 30 s`);
const browser = await chromium.launch();
try {
  const todo = SCENES.map((shot, i) => ({ shot, i })).filter(({ shot }) => !only.length || only.includes(shot.scene));
  const waiting = [...todo].sort((a, b) => b.shot.length - a.shot.length);
  const clip = (i) => path.join(work, `${i}.mp4`);
  const worker = async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const { shot, i } = job;
      if (preview) {
        const times = Array.from({ length: 6 }, (_, k) => 0.3 + (k * (shot.length - 0.6)) / 5);
        let k = 0;
        const { writeFileSync } = await import('node:fs');
        await record(browser, shot, size, times, (png) => writeFileSync(path.join(work, `${i}-${k++}.png`), png));
        run('-reinit_filter', '0', '-i', path.join(work, `${i}-%d.png`), '-vf', 'scale=540:-1,tile=6x1', '-frames:v', '1', path.join(work, `row${i}.png`));
        continue;
      }
      // Lossless in between; the final encoding happens once.
      const encoder = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-', '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', clip(i)], { stdio: ['pipe', 'inherit', 'inherit'] });
      const done = new Promise((resolve, reject) => encoder.on('close', (code) => (code ? reject(new Error('ffmpeg failed')) : resolve())));
      await record(browser, shot, size, null, (png) => encoder.stdin.write(png) || new Promise((resolve) => encoder.stdin.once('drain', resolve)));
      encoder.stdin.end();
      await done;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (preview) {
    const sheet = path.join(tmpdir(), 'offline-report-video.png');
    const rows = todo.flatMap(({ i }) => ['-i', path.join(work, `row${i}.png`)]);
    run(...rows, ...(todo.length > 1 ? ['-filter_complex', `vstack=inputs=${todo.length}`] : []), sheet);
    console.log(sheet);
  } else {
    mkdirSync(path.dirname(OUT), { recursive: true });
    const inputs = SCENES.flatMap((_, i) => ['-i', clip(i)]);
    // H.264 High, 4:2:0, 30 frames a second and a silent AAC track: what X and nearly every player accept.
    run(...inputs, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex',
      `${SCENES.map((_, i) => `[${i}:v]`).join('')}concat=n=${SCENES.length}:v=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`,
      '-map', '[v]', '-map', `${SCENES.length}:a`, '-t', length.toFixed(3), '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-preset', 'slow', '-crf', '17', '-maxrate', '10M', '-bufsize', '20M', '-g', '60',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', OUT);
    console.log(`${path.relative(process.cwd(), OUT)} (${length.toFixed(1)} s, ${(statSync(OUT).size / 1e6).toFixed(1)} MB)`);
  }
} finally {
  await browser.close();
  rmSync(work, { recursive: true, force: true });
}
