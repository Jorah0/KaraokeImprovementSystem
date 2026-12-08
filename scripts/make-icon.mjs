// Renders build/icon.svg to build/icon.png (1024 px, transparent corners) with the installed Chrome.
// electron-builder makes the Windows .ico from that PNG. Run after changing the icon: npm run icon
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const build = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
const svg = readFileSync(join(build, 'icon.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator('svg').screenshot({ path: join(build, 'icon.png'), omitBackground: true });
  console.log('wrote build/icon.png');
} finally {
  await browser.close();
}
