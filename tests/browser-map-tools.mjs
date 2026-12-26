import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';

const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.ORION_BROWSER_EXECUTABLE || (fs.existsSync(macChrome) ? macChrome : undefined);
const browser = process.env.ORION_BROWSER === "webkit"
  ? await webkit.launch()
  : await chromium.launch({ executablePath });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
fs.mkdirSync('artifacts', { recursive: true });
await page.addInitScript(() => {
  localStorage.setItem('orion_onboarding_complete', 'true');
  localStorage.setItem('orion_changelog_dismissed', '1.1.2-map-reliability');
});

try {
  await page.goto(process.env.ORION_TEST_URL || 'http://127.0.0.1:4174/?orionStatic=1');
  await page.waitForFunction(() => window.viewer && !document.getElementById('orionLoadingScreen'));
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  assert.equal(await page.locator('.timeline-mode, .transport-button').evaluateAll(buttons =>
    buttons.every(button => button.textContent.trim() === '' && button.getAttribute('aria-label') && button.querySelector('svg'))), true);
  assert.equal(await page.getByRole('button', { name: 'Loop playback' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Loop playback' }).click();
  assert.equal(await page.getByRole('button', { name: 'Loop playback' }).getAttribute('aria-pressed'), 'false');
  await page.screenshot({ path: 'artifacts/orion-timeline-icons.png' });
  await page.getByRole('button', { name: 'CameraNet', exact: true }).click();
  await page.getByRole('heading', { name: 'Cameras in view' }).waitFor();
  await page.getByRole('searchbox', { name: 'Filter cameras' }).fill('unmatched-test');
  await page.getByText('Turn on CameraNet to browse live feeds.').waitFor();

  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await page.getByRole('button', { name: 'Switch 2D / 3D' }).click();
  await page.waitForFunction(() => viewer.scene.mode === Cesium.SceneMode.SCENE2D);
  await page.getByRole('button', { name: 'Switch 2D / 3D' }).click();
  await page.waitForFunction(() => viewer.scene.mode === Cesium.SceneMode.SCENE3D);
  await page.getByRole('button', { name: 'Measure map' }).click();
  await page.keyboard.press('Escape');
  await page.mouse.click(710, 430);
  await page.mouse.click(760, 450);
  await page.mouse.click(730, 510);
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await page.getByText(/km · Approx. .*km²/).waitFor();
  const exported = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export GeoJSON' }).click();
  assert.equal((await exported).suggestedFilename(), 'orion-measurement.geojson');

  const pngDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save map image' }).click();
  const png = await pngDownload;
  assert.equal(png.suggestedFilename(), 'orion-map.png');
  assert.ok((await fs.promises.stat(await png.path())).size > 10000);

  await page.getByText('Presets and watch areas').click();
  await page.getByLabel('Name', { exact: true }).fill('Test bookmark');
  await page.getByRole('button', { name: 'Bookmark scene' }).click();
  await page.getByRole('button', { name: 'Test bookmark', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Split compare' }).click();
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.locator('#comparePresentation').selectOption('opacity');
  await page.waitForFunction(() => Array.from({ length: viewer.imageryLayers.length }, (_, i) => viewer.imageryLayers.get(i))
    .some(layer => layer.orionComparisonOverlay), null, { timeout: 20000 });
  await page.locator('#comparePresentation').selectOption('lens');
  await page.locator('.orion-comparison-lens').waitFor();
  await page.locator('#comparePresentation').selectOption('swipe');
  await page.locator('.orion-comparison-lens').waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
  console.log('Icon controls, CameraNet directory, 2D / 3D, measurement export, scene bookmark and comparison modes passed.');
} finally {
  await browser.close();
}
