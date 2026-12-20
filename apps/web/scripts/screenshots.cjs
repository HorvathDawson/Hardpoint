/**
 * Workbench screenshots for docs/screenshots (dev aid, not part of the app).
 * Usage: start `pnpm --filter web dev`, then
 *   PLAYWRIGHT=<path to the playwright package> node apps/web/scripts/screenshots.cjs <url> <outDir> [only]
 */
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const path = require('path');

const url = process.argv[2] || 'http://localhost:5173/';
const out = process.argv[3] || 'docs/screenshots';
const only = process.argv[4];

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  const shot = async (name) => {
    if (only && !name.includes(only)) return;
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(out, name) });
    console.log('saved', name);
  };
  const menu = async (top) => page.locator('.mb-top', { hasText: new RegExp(`^${top}$`) }).dispatchEvent('mousedown');
  const item = async (name) => page.locator('.mb-menu .mb-item', { hasText: name }).first().click();
  const esc = async () => {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
  };

  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(2500);
  await shot('01-workbench.png');

  await menu('File');
  await shot('02-file-menu.png');
  await page.locator('.mb-top', { hasText: /^View$/ }).hover();
  await page.locator('.mb-menu .mb-item', { hasText: 'Layout' }).first().hover();
  await shot('03-menu-bar-view.png');
  await esc();
  await page.mouse.click(840, 500);

  // select a ball joint: Inspector shows "How to measure"
  await page.locator('.hp-table td.name', { hasText: /Lower Ball Joint/i }).first().click();
  await shot('04-inspector-how-to-measure.png');
  await page.keyboard.press('F1');
  await page.waitForSelector('.guide');
  await shot('05-measuring-guide.png');
  await esc();

  await page.locator('.toolbar .sym-toggle').click();
  await page.locator('.hp-table td.name', { hasText: /Tie Rod|Rack/i }).first().hover();
  await shot('06-symmetric-on.png');
  await page.locator('.toolbar .sym-toggle').click();

  await menu('Geometry');
  await item('Widen / narrow track');
  await page.waitForSelector('.panel.geometry');
  const input = page.locator('.panel.geometry input.input').first();
  await input.fill('1');
  await page.waitForTimeout(500);
  await shot('07-global-edit-preview.png');

  await menu('Analysis');
  await item('Bump steer');
  await page.waitForSelector('.panel.bump');
  await page.locator('.panel.bump button', { hasText: 'Optimise bump steer' }).click();
  await page.locator('.panel.bump button', { hasText: 'Optimise again' }).waitFor({ timeout: 120000 });
  await shot('08-bump-steer-before-after.png');
  await page.locator('.panel.bump button', { hasText: 'Discard' }).click();

  await menu('View');
  await page.locator('.mb-menu .mb-item', { hasText: 'Panels' }).first().hover();
  await page.locator('.mb-submenu .mb-item', { hasText: 'Graphs' }).first().click();
  await page.waitForSelector('.panel.graphs');
  await page.locator('.panel.graphs button', { hasText: 'Enlarge' }).first().click();
  await page.waitForTimeout(800);
  await page.mouse.move(500, 330);
  await shot('09-graphs-enlarged.png');
  await page.locator('.graphs-pop button', { hasText: 'Close large view' }).first().click();

  await menu('Settings');
  await item('All settings');
  await page.waitForSelector('.settings');
  await page.locator('.radio-card', { hasText: 'Metric (mm)' }).click();
  await shot('10-settings-units-metric.png');
  await esc();
  await page.waitForTimeout(800);
  await shot('11-workbench-metric.png');

  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
