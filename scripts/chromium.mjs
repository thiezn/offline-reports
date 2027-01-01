// Finds Playwright's Chromium if it happens to be installed. It is not a dependency of this repository.
import { createRequire } from 'node:module';

export const chromium = (() => {
  for (const base of [import.meta.url, '/']) {
    try {
      return createRequire(base)('playwright').chromium;
    } catch { /* try the next place */ }
  }
  return null;
})();

export const HOW_TO_INSTALL = 'npm install --no-save playwright && npx playwright install chromium';
