import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const chrome = process.env.ORION_BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = process.env.ORION_BROWSER === 'webkit'
  ? await webkit.launch()
  : await chromium.launch({ executablePath: fs.existsSync(chrome) ? chrome : undefined });
try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const app = new URL(process.env.ORION_TEST_URL || 'http://127.0.0.1:4174/');
  fs.mkdirSync('artifacts', { recursive: true });
  const file = 'artifacts/orion-hazard-replay-test.html';
  if (process.env.ORION_TEST_REPLAY_UI === '1') {
    await page.addInitScript(() => {
      localStorage.setItem('orion_onboarding_complete', 'true');
      localStorage.setItem('orion_changelog_dismissed', '1.1.2-map-reliability');
    });
    await page.goto(app.href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.viewer && !document.getElementById('orionLoadingScreen'), null, { timeout: 60000 });
    await page.getByRole('button', { name: 'Explore', exact: true }).dispatchEvent('click');
    await page.getByRole('button', { name: 'Export offline hazard replay' }).dispatchEvent('click');
    const link = page.getByRole('link', { name: 'Download offline replay' });
    await link.waitFor({ timeout: 20000 });
    const download = page.waitForEvent('download');
    await link.focus();
    await page.keyboard.press('Enter');
    await (await download).saveAs(file);
  } else {
    const harness = new URL('/orion-replay-test', app);
    await page.route(harness.href, route => route.fulfill({
      contentType: 'text/html',
      body: '<script src="/orion-local-api.generated.js"></script><script src="/orion-replay-bundle.js"></script>'
    }));
    await page.goto(harness.href, { waitUntil: 'domcontentloaded' });
    const health = await page.evaluate(() => OrionLocalApi.providerStatus());
    assert.ok(health.feeds.some(feed => feed.id === 'wildfires' && feed.collected_at));
    const html = await page.evaluate(async () => {
      const bundle = await OrionReplayBundle.create('Project Orion hazard replay', [-180, -90, 180, 90], location.origin);
      return bundle.text();
    });
    fs.writeFileSync(file, html);
  }

  const offline = await context.newPage();
  await context.setOffline(true);
  if (process.env.ORION_BROWSER === 'webkit') {
    // Playwright's embedded WebKit cannot navigate to file:// with offline emulation.
    await offline.setContent(fs.readFileSync(file, 'utf8'));
  } else {
    await offline.goto(pathToFileURL(fs.realpathSync(file)).href);
  }
  await offline.getByRole('heading', { name: 'Project Orion hazard replay' }).waitFor();
  const frames = Number(await offline.getByRole('slider', { name: 'Observation' }).getAttribute('max'));
  assert.ok(frames > 0, 'The export should contain multiple real observations');
  const first = await offline.locator('#replay-time').textContent();
  await offline.getByRole('slider', { name: 'Observation' }).press('End');
  const last = await offline.locator('#replay-time').textContent();
  assert.notEqual(first, last);
  console.log('Generated API client and self-contained offline hazard replay passed.');
} finally {
  await browser.close();
}
