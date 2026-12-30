/* UI smoke test: tokens, card separation, touch targets, nav, native search, no overflow.
 *
 * Needs the `playwright` npm package and Playwright's Firefox build (the project rule is
 * headless Firefox only, never Chrome/Edge/Opera):
 *   NODE_PATH=<dir containing node_modules/playwright> PLAYWRIGHT_BROWSERS_PATH=<ms-playwright dir> \
 *   [FIREFOX_PATH=<firefox.exe, if the browser build does not match the npm package>] \r
 *   UI_TEST_URL=http://127.0.0.1:8124/ node tools/test-library-browser.cjs
 * Serve the repo first, e.g. `python -m http.server 8124`. UI_TEST_URL must end in "/".
 */
let firefox;
try { ({ firefox } = require('playwright')); }
catch (e) { console.error('SKIP: the "playwright" npm package is not installed; set NODE_PATH (see header).'); process.exit(2); }
const assert = require('node:assert/strict');
const BASE = (process.env.UI_TEST_URL || 'http://127.0.0.1:8124/').replace(/\/?$/, '/');
(async () => {
  const browser = await firefox.launch({ headless: true, executablePath: process.env.FIREFOX_PATH || undefined });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(BASE + 'index.html');
    // A fresh profile shows the terms gate over every page; accept it once.
    const gate = page.locator('#cg-agree');
    if (await gate.count()) {
      await gate.check();
      await page.getByText('Agree & enter').click();
    }
    await page.waitForSelector('#g-suggested .tile', { timeout: 30000 });
    const design = await page.evaluate(() => ({
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      gap: parseFloat(getComputedStyle(document.querySelector('.grid')).gap),
      radius: parseFloat(getComputedStyle(document.querySelector('.tile')).borderRadius),
      target: document.querySelector('.tile-star').getBoundingClientRect().height,
      primary: document.querySelectorAll('.rail-nav > a').length
    }));
    assert.equal(design.accent.toLowerCase(), '#75a7ff', 'default theme uses calm blue');
    assert.ok(design.gap >= 16, 'game cards have breathing room');
    assert.ok(design.radius >= 10, 'cards are clearly separated surfaces');
    assert.ok(design.target >= 44, 'pin buttons have touch-sized targets');
    assert.ok(design.primary <= 7, 'primary navigation stays focused (7 since Minecraft!/Sponsored/Lounge joined the rail)');
    await page.locator('#home-search').fill('chess');
    await page.locator('#home-search').press('Enter');
    await page.waitForURL('**/browse.html?q=chess');
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const route of ['index.html', 'browse.html', 'library.html', 'categories.html', 'settings.html', 'login.html']) {
        await page.goto(BASE + route, { waitUntil: 'load' });
        await page.waitForTimeout(300);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(over <= 0, `${route} fits ${width}px (overflow ${over}px)`);
      }
    }
    console.log('PASS: blue tokens, card separation, touch targets, focused navigation, native search; six routes at four viewport widths.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
