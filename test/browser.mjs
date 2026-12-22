/* Helpers for the browser tests. Needs Playwright with Chromium. */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

export const SHOTS = process.env.SHOTS;      // a folder: also save screenshots there

export async function openBrowser() {
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });      // a made-up camera
  const problems = [];
  return {
    problems,
    /* a new context shares nothing with the others, like another device */
    async device(name) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true });
      const watch = page => {
        page.on('pageerror', e => problems.push(`${name}: ${e.message}`));
        page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
        page.setDefaultTimeout(10000);
      };
      context.on('page', watch);
      const page = await context.newPage();
      return { name, context, page };
    },
    close: () => browser.close(),
  };
}

export async function logIn(page, s, vars = s.vars) {
  await page.goto(s.url + '/');
  await page.fill('[name=username]', vars.LEDGER_USERNAME);
  await page.fill('[name=password]', vars.LEDGER_PASSWORD);
  await page.click('button');
}
export const ready = page => page.waitForFunction(() => document.getElementById('loading')?.style.display === 'none');
export const tab = (page, name) => page.click(`#nav button[data-s=${name}]`);
export const noSheet = page => page.waitForFunction(() => !document.querySelector('.sheet.on'));
export const syncNow = page => page.evaluate(() => Cloud.sync());
export const data = page => page.evaluate(() => db);
export const shot = async (page, name) => {
  if (!SHOTS) return;
  await page.waitForFunction(() => getComputedStyle(document.getElementById('toast') || document.body).opacity === '0' || !document.getElementById('toast'));
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

export async function saveProfile(page, p = { age: 30, h: 180, w: 90, tw: 80 }) {
  await tab(page, 'prog');
  for (const [k, v] of Object.entries(p)) await page.fill('#f-' + k, String(v));
  await page.click('#b-save');
}
export async function addMeal(page, name, kcal, { fav = false } = {}) {
  await tab(page, 'today');
  await page.click('#b-add');
  await page.click('#sheet-add .tabs button:last-child');
  await page.fill('#n-name', name); await page.fill('#n-kcal', String(kcal));
  await page.setChecked('#n-fav', fav);
  await page.click('#n-save');
  await noSheet(page);
}
export async function weigh(page, kg) {
  if (await page.locator('#b-logweight-today').isDisabled()) {     // logged today already: remove it first, as a user would
    await tab(page, 'prog'); await page.locator('[data-delwi]').first().click();
  }
  await tab(page, 'today');
  await page.click('#b-logweight-today');
  await page.fill('#wt-kg', String(kg)); await page.click('#wt-save');
  await noSheet(page);
}
export const meals = async page => Object.values((await data(page)).entries).flat().map(m => m.name);
