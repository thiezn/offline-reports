// Drives the built reports in Chromium. Skipped when Playwright is not installed; it is not a dependency.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '../scripts/chromium.mjs';
import { block, build, dataset } from './helpers.mjs';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));

describe('in a browser', { concurrency: 4, skip: chromium ? false : 'Playwright is not installed' }, () => {
  let browser;
  let dir;
  before(async () => {
    browser = await chromium.launch();
    dir = mkdtempSync(path.join(tmpdir(), 'offline-report-browser-'));
  });
  after(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true });
  });

  /** Opens a file and fails the test on any script error, policy violation or network request. */
  async function open(t, file, { hash = '', ...options } = {}) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true, ...options });
    const page = await context.newPage();
    const problems = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
    page.on('request', (request) => !/^(file|data|blob):/.test(request.url()) && problems.push(`request: ${request.url()}`));
    t.after(async () => {
      await context.close();
      assert.deepEqual(problems, []);
    });
    await page.goto(pathToFileURL(file).href + hash);
    return page;
  }
  const openBody = (t, body, options) => {
    const { html, messages } = build(body);
    assert.equal(messages, '');
    const file = path.join(dir, `${Math.random().toString(36).slice(2)}.html`);
    writeFileSync(file, html);
    return open(t, file, options);
  };
  const people = `# A\n\n${block('table', { id: 't', data: 'rows', pageSize: 2, columns: [{ field: 'name' }, { field: 'city' }, { field: 'n', format: 'integer' }, { field: 'note', hidden: true }] })}
${dataset('id=rows format=csv', 'id,name,city,n,note\n1,Anna Smit,Utrecht,10,secret\n2,Bob Smit,Delft,9,\n3,Carl Bos,Utrecht,100,\n4,Dora Smit,UTRECHT,1,=1+1')}`;
  const cells = (page, column) => page.locator(`.table tbody tr td:nth-child(${column})`).allTextContents();

  for (const name of readdirSync(examples)) {
    for (const width of [1440, 390]) {
      test(`${name} at ${width}px: every chapter, step and block works`, async (t) => {
        const page = await open(t, path.join(examples, name, 'report.html'), { viewport: { width, height: 900 }, colorScheme: width === 390 ? 'dark' : 'light' });
        const chapters = await page.$$eval('.nav-chapter', (links) => links.map((a) => a.getAttribute('href')));
        for (const chapter of chapters) {
          await page.evaluate((hash) => (location.hash = hash), chapter);
          await page.waitForTimeout(60);
          assert.equal(await page.$$eval('.chapter', (all) => all.filter((c) => c.offsetParent !== null).length), 1, chapter);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert.ok(overflow <= 0, `${chapter} scrolls sideways by ${overflow}px`);
          for (const player of await page.$$('.chapter .has-steps')) {
            if (!(await player.isVisible())) continue;
            const next = await player.$('[aria-label="Next step"]');
            for (let i = 0; i < 40 && await next.isEnabled(); i++) {
              await next.click();
              const title = (await (await player.$('.inspector-title'))?.textContent()) ?? '';
              assert.ok(title.trim(), `${chapter}: a step has no title`);
            }
          }
        }
      });
    }
  }

  test('the block reference works', async (t) => {
    const page = await openBody(t, readFileSync(new URL('../skills/offline-report/references/blocks.md', import.meta.url), 'utf8'), { hash: '#playthrough-example@1' });
    assert.equal(await page.locator('#playthrough-example .pane:visible').count(), 2);
    for (const chapter of await page.$$eval('.nav-chapter', (links) => links.map((a) => a.getAttribute('href')))) {
      await page.evaluate((hash) => (location.hash = hash), chapter);
      await page.waitForTimeout(60);
    }
  });

  test('search: case-insensitive, space means AND, only visible columns count', async (t) => {
    const page = await openBody(t, people);
    const search = page.locator('.table input[type=search]');
    await search.fill('smit UTRECHT');
    assert.deepEqual(await cells(page, 1), ['Anna Smit', 'Dora Smit']);
    assert.match(await page.locator('.table-count').textContent(), /2 of 4/);
    await search.fill('secret');
    assert.match(await page.locator('.table tbody').textContent(), /No rows match/);
    await page.locator('summary', { hasText: 'Columns' }).click();
    await page.getByLabel('Note').check();
    assert.deepEqual(await cells(page, 1), ['Anna Smit']);
    await page.getByLabel('City').uncheck();
    await search.fill('utrecht');
    assert.match(await page.locator('.table tbody').textContent(), /No rows match/);
  });

  test('sorting is numeric, cycles through three states and is announced', async (t) => {
    const page = await openBody(t, people);
    const head = page.locator('th', { hasText: 'N' }).last();
    await head.locator('button').click();
    assert.equal(await head.getAttribute('aria-sort'), 'ascending');
    assert.deepEqual(await cells(page, 3), ['1', '9']);
    await head.locator('button').click();
    assert.deepEqual(await cells(page, 3), ['100', '10']);
    await head.locator('button').click();
    assert.deepEqual(await cells(page, 1), ['Anna Smit', 'Bob Smit']);
  });

  test('paging and page size', async (t) => {
    const page = await openBody(t, people);
    await page.getByLabel('Next page').click();
    assert.deepEqual(await cells(page, 1), ['Carl Bos', 'Dora Smit']);
    assert.ok(await page.getByLabel('Next page').isDisabled());
    await page.getByLabel('Rows per page').selectOption('10');
    assert.equal((await cells(page, 1)).length, 4);
  });

  test('CSV export holds the filtered rows and disarms formulas', async (t) => {
    const page = await openBody(t, people);
    await page.locator('summary', { hasText: 'Columns' }).click();
    await page.getByLabel('Note').check();
    await page.locator('.table input[type=search]').fill('dora');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()]);
    const text = readFileSync(await download.path(), 'utf8').replace(/^\ufeff/, '');
    assert.equal(text.trim(), "Name,City,N,Note\r\nDora Smit,UTRECHT,1,'=1+1");
  });

  test('the legend filters series', async (t) => {
    const page = await openBody(t, `# A\n\n${block('chart', { id: 'c', type: 'bar', data: 'd', x: 'x', series: [{ field: 'a' }, { field: 'b' }] })}${dataset('id=d format=csv key=x', 'x,a,b\np,1,200\nq,2,300')}`);
    assert.equal(await page.locator('.bar').count(), 4);
    const item = page.locator('.legend-item').nth(1);
    await item.click();
    assert.equal(await item.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.bar').count(), 2);
    assert.ok(!(await page.locator('.chart svg').last().textContent()).includes('300'), 'the axis rescales');
    await item.click();
    assert.equal(await page.locator('.bar').count(), 4);
  });

  test('a playthrough highlights, changes state and can be linked to', async (t) => {
    const page = await open(t, path.join(examples, 'raft-consensus/report.html'), { hash: '#cluster@5' });
    const cluster = page.locator('.graph-svg').first();
    await cluster.locator('.node.is-focus').first().waitFor();
    assert.match(await cluster.locator('.node[data-id="s3"]').textContent(), /leader, term 2/);
    await page.getByLabel('Previous step').first().click();
    assert.match(await cluster.locator('.node[data-id="s3"]').textContent(), /candidate, term 2/);
    assert.match(page.url(), /#cluster@4$/);
  });

  test('a combined playthrough brings the focused block to the front', async (t) => {
    const page = await open(t, path.join(examples, 'ssrf-breach/report.html'), { hash: '#full-attack@6' });
    const table = page.locator('.pane[data-kind="table"]');
    await table.waitFor({ state: 'visible' });
    assert.ok(await table.locator('tr.is-focus').count() >= 4);
    assert.equal(await page.locator('#full-attack .pane:visible').count(), 1);
  });

  test('the tree opens with the keyboard and reports its state', async (t) => {
    const page = await open(t, path.join(examples, 'codebase-health/report.html'), { hash: '#code-map' });
    const first = page.locator('.tree [role=treeitem]').first();
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    await first.focus();
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.locator('.tree [role=treeitem]').count(), 1);
    assert.equal(await first.getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('ArrowRight');
    assert.ok(await page.locator('.tree [role=treeitem]').count() > 1);
  });

  test('full screen opens, fits and closes with Escape', async (t) => {
    const page = await open(t, path.join(examples, 'multi-region-design/report.html'), { hash: '#architecture' });
    await page.getByLabel('Full screen').first().click();
    const box = await page.locator('.is-expanded .graph-svg').boundingBox();
    assert.ok(box.height > 500 && box.y + box.height <= 1000, JSON.stringify(box));
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.is-expanded').count(), 0);
  });

  test('hostile data does not execute', async (t) => {
    const evil = '<img src=x onerror="window.hacked=1"></script><script>window.hacked=1</script>';
    const page = await openBody(t, `# A\n\n${block('graph', { id: 'g', title: evil, nodes: [{ id: 'a', label: evil, sublabel: evil, badge: evil, description: evil, payloads: [{ text: evil, title: evil, lang: 'html' }] }], steps: [{ title: evil, description: evil, focus: ['a'] }] })}${block('table', { id: 't', data: 'd', detail: [{ field: 'v' }] })}${block('chart', { id: 'c', type: 'pie', data: 'd', label: 'v', value: 'n' })}${dataset('id=d', JSON.stringify([{ id: evil, v: evil, n: 1 }]))}`);
    await page.getByLabel('Next step').click();
    await page.getByLabel('Show details').click();
    await page.locator('.table input[type=search]').fill('<img');
    await page.locator('.slice').hover({ position: { x: 20, y: 144 } });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    assert.equal(await page.locator('img').count(), 0);
  });

  test('a link to a section below a diagram ends at that section, also on a phone', async (t) => {
    const page = await open(t, path.join(examples, 'codebase-health/report.html'), { hash: '#what-comes-out', viewport: { width: 390, height: 800 } });
    await page.waitForTimeout(300);
    // Near the end of the page it cannot reach the top, but it has to be in view.
    const top = await page.evaluate(() => document.getElementById('what-comes-out').getBoundingClientRect().top);
    assert.ok(top > 40 && top < 400, `at ${top} px`);
  });

  test('an embedded image loads, enlarges and closes', async (t) => {
    const page = await open(t, path.join(examples, 'codebase-health/report.html'), { hash: '#what-comes-out', viewport: { width: 800, height: 900 } });
    const image = page.locator('.image img');
    assert.ok(await image.evaluate((element) => element.complete && element.naturalWidth > 1000));
    const width = (locator) => locator.evaluate((element) => element.getBoundingClientRect().width);
    const before = await width(image);
    for (const close of [() => page.keyboard.press('Escape'), () => page.getByRole('button', { name: 'Close' }).click()]) {
      await page.locator('.image-zoom').focus();
      await page.keyboard.press('Enter');
      assert.ok(await width(page.locator('.image-dialog img')) > before);
      await close();
      await page.waitForFunction(() => !document.querySelector('.image-dialog'));
    }
    assert.equal(await page.evaluate(() => document.activeElement.className), 'image-zoom', 'focus returns');
  });

  test('printing shows every chapter and tab', async (t) => {
    const page = await open(t, path.join(examples, 'multi-region-design/report.html'));
    await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
    await page.emulateMedia({ media: 'print' });
    const chapters = await page.locator('.chapter').count();
    assert.equal(await page.$$eval('.chapter', (all) => all.filter((c) => c.getBoundingClientRect().height > 0).length), chapters);
    assert.equal(await page.$$eval('[role=tabpanel]', (all) => all.filter((c) => c.getBoundingClientRect().height === 0).length), 0);
    // A fade-in that restarts when a chapter is revealed would print blank pages.
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
  });

  test('the color mode switch overrides the system setting', async (t) => {
    const page = await open(t, path.join(examples, 'raft-consensus/report.html'));
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await background();
    await page.getByLabel('Dark', { exact: true }).click();
    assert.notEqual(await background(), light);
  });
});
