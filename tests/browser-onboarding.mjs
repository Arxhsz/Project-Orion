import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';

const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.ORION_BROWSER_EXECUTABLE || (fs.existsSync(macChrome) ? macChrome : undefined);
const browser = process.env.ORION_BROWSER === "webkit"
  ? await webkit.launch()
  : await chromium.launch({ executablePath });

try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width === 320 ? 568 : 850 } });
    await page.addInitScript(() => {
      localStorage.setItem('orion_onboarding_complete', 'true');
      localStorage.setItem('orion_changelog_dismissed', '1.1.2-map-reliability');
    });
    await page.goto(process.env.ORION_TEST_URL || 'http://127.0.0.1:4174/?orionStatic=1', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => OrionOnboarding.showChangelog());
    const close = page.getByRole('button', { name: 'Close changelog' });
    const centers = await close.evaluate(button => {
      const center = element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x + width / 2, y + height / 2];
      };
      return [center(button), center(button.querySelector('.close-icon'))];
    });
    const [[buttonX, buttonY], [iconX, iconY]] = centers;
    assert.ok(Math.hypot(buttonX - iconX, buttonY - iconY) <= 0.5, 'Close icon must be centered within half a CSS pixel');
    await close.focus();
    await page.keyboard.press('Enter');
    await page.locator('#orionChangelog').waitFor({ state: 'detached' });

    await page.evaluate(() => OrionOnboarding.startOnboarding());
    await page.waitForFunction(mobile => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      if (!document.querySelector('.onboarding-spotlight.is-visible')) return false;
      const target = rect(mobile ? '.orion-mobile-search' : '#searchForm');
      const spotlight = rect('.onboarding-spotlight');
      const card = rect('.onboarding-card');
      return spotlight.top <= target.top + 1 && spotlight.left <= target.left + 1 &&
        spotlight.right >= target.right - 1 && spotlight.bottom >= target.bottom - 1 &&
        card.top >= spotlight.bottom && card.right <= innerWidth + 1;
    }, width < 761);
    console.log(`Onboarding highlight and changelog close control passed at ${width}px`);
    await page.close();
  }
} finally {
  await browser.close();
}
