import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const chrome = process.env.ORION_BROWSER_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = process.env.ORION_BROWSER === "webkit"
  ? await webkit.launch()
  : await chromium.launch({ headless: true, executablePath: fs.existsSync(chrome) ? chrome : undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const mediaResponses = [];
page.on('response', response => {
  if (new URL(response.url()).pathname === '/camera/hls') {
    mediaResponses.push({ status: response.status(), type: response.headers()['content-type'] });
  }
});
page.on('pageerror', error => errors.push(error.message));
await page.route('**/__orion_dev/version', route => route.fulfill({ status: 404 }));
let releaseHealth;
const healthGate = new Promise(resolve => { releaseHealth = resolve; });
await page.route('**/camera/health*', async route => {
  await healthGate;
  await route.continue();
});
await page.addInitScript(() => {
  localStorage.setItem('orion_onboarding_complete', 'true');
  localStorage.setItem('orion_changelog_dismissed', '1.1.2-map-reliability');
  localStorage.setItem('orion:shellVersion', '4');
});

try {
  await page.goto(process.env.ORION_TEST_URL || 'http://127.0.0.1:4174/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.CameraNet && window.viewer && !document.getElementById('orionLoadingScreen'), null, { timeout: 60000 });

  const selected = await page.evaluate(() => {
    const camera = {
      id: 'caltrans-d4-283',
      name: 'W580 at 35th Avenue',
      provider: 'Caltrans CCTV',
      state: 'CA',
      lat: 37.804,
      lon: -122.207,
      stream_type: 'hls',
      stream_available: true,
      stream_url: '/camera/hls?url=' + encodeURIComponent('https://wzmedia.dot.ca.gov/D4/W580_at_35th_Av.stream/playlist.m3u8') + '&cid=caltrans-d4-283'
    };
    CameraNet.state.cameras = [camera];
    return {
      accepted: CameraNet.selectCameraById(viewer, camera.id),
      videoAttached: !!document.getElementById('cameraNetVideo')
    };
  });
  assert.deepEqual(selected, { accepted: true, videoAttached: true });
  releaseHealth();

  try {
    await page.waitForFunction(() => {
      const video = document.getElementById('cameraNetVideo');
      return video && video.readyState >= 2 && CameraNet.state.playbackPhase === 'playing';
    }, null, { timeout: 45000 });
  } catch (error) {
    console.error(await page.evaluate(() => ({
      status: CameraNet.state.playbackPhase,
      message: document.getElementById('cameraFrame').textContent,
      mediaError: document.getElementById('cameraNetVideo')?.error?.code
    })), mediaResponses, errors);
    throw error;
  }

  await page.locator('#cameraNetVideo').evaluate(video => video.dispatchEvent(new Event('waiting')));
  await page.waitForFunction(() => CameraNet.state.playbackPhase === 'buffering');
  assert.equal(await page.locator('.camera-playback-status').isVisible(), true);
  await page.locator('#cameraNetVideo').evaluate(video => video.dispatchEvent(new Event('canplay')));
  await page.waitForFunction(() => CameraNet.state.playbackPhase === 'playing');

  await page.locator('#cameraClose').click();
  await page.waitForFunction(() => CameraNet.state.playbackPhase === 'idle');
  const closedState = await page.evaluate(() => ({
    hidden: document.getElementById('cameraWindow').classList.contains('hidden'),
    hlsReleased: CameraNet.state.currentHls === null,
    selectedReleased: CameraNet.state.selectedCamera === null
  }));
  assert.deepEqual(closedState, { hidden: true, hlsReleased: true, selectedReleased: true });
  assert.deepEqual(errors, []);
  console.log('CameraNet starts before health checks, plays HLS, exposes buffering state, and releases playback on close.');
} finally {
  releaseHealth();
  await browser.close();
}
