/**
 * Responsiveness probe (dev aid, not part of the app). Measure a PRODUCTION build: `pnpm --filter web build`, then
 * `pnpm --filter web preview --port 4791`, then
 *   PLAYWRIGHT=<path to the playwright package> [CHROME=<chrome binary>] [THROTTLE=4] [BUDGETS=quick,normal,thorough] \
 *     node apps/web/scripts/perf.cjs http://localhost:4791/
 * Prints, per interaction: main-thread long tasks (count / total / worst ms), frame rate and the worst frame gap; for
 * the motion sliders the input -> 2nd frame latency (33 ms = the floor, i.e. the work fits in one frame) and the WebGL
 * programs compiled during the drag (must be 0: a re-link per step was the drei <Line> regression, see FatLine.tsx).
 * THROTTLE=4 (Chrome CPU throttling) approximates a slow laptop. Reference numbers (M-series Mac, 2026-12-05): load
 * long tasks ~150 ms, slider p50 33 ms (54 ms at THROTTLE=4), optimizer "normal" 0.15-0.45 s at 60 fps.
 */
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const url = process.argv[2] || 'http://localhost:4791/';

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--enable-unsafe-webgpu'] });
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 } });
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.addInitScript(() => {
    window.__lt = [];
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lt.push([e.startTime, e.duration]);
    }).observe({ type: 'longtask', buffered: true });
    window.__frames = [];
    const f = (t) => {
      window.__frames.push(t);
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
    window.__programs = 0;
    for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const c0 = C.prototype.createProgram;
      C.prototype.createProgram = function () {
        window.__programs++;
        return c0.call(this);
      };
    }
  });
  if (process.env.THROTTLE) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE) });
  }
  const now = () => page.evaluate(() => performance.now());
  const report = async (name, t0) => {
    const r = await page.evaluate((t0) => {
      const lt = window.__lt.filter(([s]) => s >= t0);
      const fr = window.__frames.filter((t) => t >= t0);
      let maxGap = 0;
      for (let i = 1; i < fr.length; i++) maxGap = Math.max(maxGap, fr[i] - fr[i - 1]);
      const span = performance.now() - t0;
      return {
        longTasks: lt.length, longMs: Math.round(lt.reduce((a, [, d]) => a + d, 0)), worstMs: Math.round(Math.max(0, ...lt.map(([, d]) => d))),
        fps: Math.round((fr.length / span) * 1000), maxGapMs: Math.round(maxGap),
      };
    }, t0);
    console.log(name.padEnd(26), JSON.stringify(r));
  };
  const sweep = (el) =>
    el.evaluate(async (input) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      const min = Number(input.min), max = Number(input.max);
      const times = [];
      for (let i = 0; i <= 40; i++) {
        const a = performance.now();
        set.call(input, String(min + ((max - min) * (i % 21)) / 20));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        times.push(performance.now() - a);
      }
      times.sort((a, b) => a - b);
      return { p50: times[20].toFixed(1), p90: times[36].toFixed(1), max: times[40].toFixed(1) };
    });
  const menu = (top) => page.locator('.mb-top', { hasText: new RegExp(`^${top}$`) }).dispatchEvent('mousedown');

  const t = Date.now();
  await page.goto(url);
  await page.waitForSelector('canvas');
  console.log('time to first canvas', Date.now() - t, 'ms');
  await page.waitForTimeout(1500);
  await report('load', 0);

  const ranges = page.locator('input[type=range]');
  for (let k = 0; k < Math.min(3, await ranges.count()); k++) {
    const t0 = await now();
    const p0 = await page.evaluate(() => window.__programs);
    const lat = await sweep(ranges.nth(k));
    const progs = (await page.evaluate(() => window.__programs)) - p0;
    console.log(`slider ${k}: input -> 2nd frame ms`, JSON.stringify(lat), 'programs compiled', progs);
    await report(`slider ${k}`, t0);
  }

  {
    const t0 = await now();
    await menu('View');
    await page.locator('.mb-menu .mb-item', { hasText: 'Panels' }).first().hover();
    await page.locator('.mb-submenu .mb-item', { hasText: 'Graphs' }).first().click();
    await page.waitForSelector('.panel.graphs');
    await page.waitForTimeout(800);
    await report('open graphs', t0);
  }

  await menu('Analysis');
  await page.locator('.mb-menu .mb-item', { hasText: 'Optimizer' }).first().click();
  await page.waitForTimeout(500);
  await page.locator('.hp-table td.name').first().click(); // select a hard point, then free it
  await page.locator('button', { hasText: 'Add selected' }).first().click();
  for (const b of (process.env.BUDGETS || 'quick,normal,thorough').split(',')) {
    await page.locator('button', { hasText: new RegExp(`^${b}$`) }).first().click();
    const t0 = await now();
    const w0 = Date.now();
    await page.locator('button', { hasText: 'Run optimizer' }).first().click();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.textContent.includes('Run optimizer') && !x.disabled), null, { timeout: 180000, polling: 100 });
    console.log(`optimizer ${b}: wall`, Date.now() - w0, 'ms');
    await report(`optimizer ${b}`, t0);
  }
  await browser.close();
})();
