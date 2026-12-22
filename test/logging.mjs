/* Scanning barcodes and changing logged meals. The camera picture and the barcode
   reader of the browser are simulated: this Chromium has none. */
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, noSheet, syncNow, data, shot, saveProfile, addMeal } from './browser.mjs';

const t = suite('logging'), s = await startServer(+process.argv[2] || 8870), b = await openBrowser();
const HIT = { code: '5900049827444', product_name: 'Lubella di Riso ryż waniliowy', brands: ['xx:Lubella'], quantity: '100 g', product_quantity: 100, nutriments: { 'energy-kcal_100g': 92, proteins_100g: 3, fat_100g: 2.5, carbohydrates_100g: 14 } };
try {
  const { page, context } = await b.device('phone'), { page: laptop } = await b.device('laptop');
  const asked = [];
  await context.route('https://search.openfoodfacts.org/**', r => { const q = new URL(r.request().url()).searchParams.get('q'); asked.push(q); r.fulfill({ json: { hits: q === 'code:' + HIT.code ? [HIT] : [] }, headers: { 'access-control-allow-origin': '*' } }); });
  await context.addInitScript(() => {
    window.seen = [];      // what the simulated reader sees, one item per look
    window.BarcodeDetector = class { static async getSupportedFormats() { return ['ean_13', 'ean_8', 'upc_a']; } async detect() { const c = window.seen.shift(); return c ? [{ rawValue: c }] : []; } };
  });
  const see = (...codes) => page.evaluate(c => { window.seen = c; }, codes);
  const visible = id => page.waitForSelector(id, { state: 'visible' });
  const cameraOn = () => page.evaluate(() => !!camera);
  const fav = async name => (await data(page)).favs.find(f => f.name === name);
  const last = async () => { const m = Object.values((await data(page)).entries).flat().pop(); return [m.name, m.kcal, m.protein, m.fat, m.carbs]; };
  await logIn(page, s); await ready(page); await saveProfile(page);

  console.log('scan a product from the database');
  await page.click('#b-add'); await page.click('#fav-scan'); await visible('#pf-camera');
  await page.waitForFunction(() => camera && document.getElementById('pf-video').videoWidth > 0);
  t.ok(true, 'one tap opens the camera');
  await shot(page, 's1-camera');
  await see('5900049827441', '5900049827444', null, '5900049827444'); await visible('#pf-one');
  t.eq([asked, await page.textContent('#pf-name'), await page.textContent('#pf-total')], [['code:5900049827444'], 'Lubella di Riso ryż waniliowy · Lubella', '92kcal'], 'a number read twice is looked up, a single misreading is not');
  t.eq(await cameraOn(), false, 'the camera is off again');
  await page.click('#pf-use'); await visible('#sheet-add');
  t.eq([await page.inputValue('#n-name'), await page.inputValue('#n-kcal')], ['Lubella di Riso ryż waniliowy', '92'], 'the entry is filled in');
  await page.fill('#n-name', 'Riso vanilla'); await page.click('#n-save'); await noSheet(page);
  t.eq([await last(), (await fav('Riso vanilla')).code], [['Riso vanilla', 92, 3, 2.5, 14], '5900049827444'], 'logged, and the favourite remembers the barcode');

  console.log('scan it again');
  await page.click('#b-add'); await page.click('#fav-scan'); await see('5900049827444', '5900049827444'); await visible('#sheet-portion');
  t.eq([asked.length, await page.textContent('#pt-name')], [1, 'Riso vanilla · 92 kcal / 100 g'], 'opens the own favourite, without asking the database');
  await page.click('#pt-add'); await noSheet(page);
  t.eq([await last(), await page.locator('.sheet.on').count()], [['Riso vanilla', 92, 3, 2.5, 14], 0], 'one more tap logs it and everything is closed');
  await page.waitForTimeout(150);
  t.eq(await page.evaluate(() => [current, history.state.sheet]), ['today', undefined], 'the back button history is clean');

  console.log('a product that is not in the database');
  await page.click('#b-add'); await page.click('#sheet-add .tabs button:first-child'); await page.click('#fav-scan'); await see('4006381333931', '4006381333931');
  await page.getByText('This barcode is not in the database').waitFor();
  await page.click('#pf-tolabel');
  t.ok(/4006381333931 will be remembered/.test(await page.textContent('#pf-codenote')), 'offers to type the label');
  await page.fill('#pl-name', 'Kabanosy'); for (const [f, v] of Object.entries({ kcal: 480, protein: 25, fat: 41, carbs: 1.2 })) await page.fill('#pl-' + f, String(v));
  await shot(page, 's2-label');
  await page.click('#pl-next'); await page.fill('#pf-grams', '30');
  t.eq([await page.textContent('#pf-total'), await page.textContent('#pf-macros')], ['144kcal', 'P 7.5 · F 12 · C 0.4 g'], 'the numbers for 100 g become those of the portion');
  await page.click('#pf-use'); await visible('#sheet-add'); await page.click('#n-save'); await noSheet(page);
  await page.click('#b-add'); await page.click('#sheet-add .tabs button:first-child'); await page.click('#fav-scan'); await see('4006381333931', '4006381333931'); await visible('#sheet-portion');
  t.eq(await page.textContent('#pt-name'), 'Kabanosy · 144 kcal / 30 g', 'the next scan finds it');
  await page.goBack(); await visible('#sheet-add'); await page.goBack(); await noSheet(page);

  console.log('camera and closing');
  await page.click('#b-add'); await page.click('#fav-scan'); await page.waitForFunction(() => camera); await page.goBack(); await visible('#sheet-add');
  t.eq(await cameraOn(), false, 'going back switches the camera off');
  await page.click('#fav-scan'); await page.waitForFunction(() => camera); await page.click('#pf-camstop');
  t.eq([await cameraOn(), await page.locator('#pf-q').isVisible()], [false, true], '"Type instead" too');
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('no', 'NotAllowedError'); }; });
  await page.click('#pf-scan'); await page.waitForTimeout(100);
  t.ok(/camera is blocked/.test(await page.textContent('#toast')), 'a blocked camera is explained');
  await page.goBack(); await visible('#sheet-add'); await page.goBack(); await noSheet(page);

  console.log('change a logged meal');
  await addMeal(page, 'Lunch', 600);
  await page.locator('#s-today .meal').filter({ hasText: 'Lunch' }).locator('.mopen').click(); await visible('#sheet-meal');
  await page.locator('#em-quick button').filter({ hasText: '1.5×' }).click();
  t.eq(await page.inputValue('#em-kcal'), '900', 'the portion can be changed with one tap');
  await page.locator('#em-quick button').filter({ hasText: '0.5×' }).click();
  t.eq(await page.inputValue('#em-kcal'), '300', 'always from what was logged');
  await page.fill('#em-name', 'Small lunch'); await page.fill('#em-kcal', '350'); await page.fill('#em-protein', '22.5'); await shot(page, 's3-edit');
  const before = (await data(page)).favs.length;
  await page.click('#em-save'); await noSheet(page);
  t.eq(await last(), ['Small lunch', 350, 22.5, 0, 0], 'saved');
  t.ok(/Small lunch/.test(await page.textContent('#s-today')) && /678/.test(await page.textContent('#s-today')), 'the Today screen follows');
  t.eq((await data(page)).favs.length, before, 'favourites stay as they are');
  await tab(page, 'cal'); await page.locator('#s-cal .mopen').filter({ hasText: 'Kabanosy' }).click(); await page.fill('#em-kcal', '150'); await page.click('#em-save'); await noSheet(page);
  t.ok(/150/.test(await page.locator('#s-cal .meal').filter({ hasText: 'Kabanosy' }).textContent()), 'also from the calendar');
  await tab(page, 'today'); await page.locator('#s-today .meal').filter({ hasText: 'Small lunch' }).locator('.del').click();
  t.ok(!(await page.textContent('#s-today')).includes('Small lunch') && await page.locator('.sheet.on').count() === 0, 'the X still deletes, without opening the editor');

  console.log('another device');
  await syncNow(page); t.eq(await page.evaluate(() => Cloud.status().refused), [], 'the server accepts everything');
  await logIn(laptop, s); await ready(laptop);
  t.eq([(await data(laptop)).favs.find(f => f.name === 'Kabanosy').code, Object.values((await data(laptop)).entries).flat().find(m => m.name === 'Kabanosy').kcal], ['4006381333931', 150], 'barcodes and changed meals are there too');
  t.eq(await laptop.evaluate(() => [document.getElementById('fav-scan').style.display, document.getElementById('pf-scan').style.display]), ['none', 'none'], 'a browser that cannot scan shows no scan button');
  await laptop.locator('#s-today .mopen').filter({ hasText: 'Kabanosy' }).click(); await laptop.fill('#em-kcal', '999');
  await page.locator('#s-today .meal').filter({ hasText: 'Kabanosy' }).locator('.del').click(); await syncNow(page); await syncNow(laptop);
  await laptop.click('#em-save'); await noSheet(laptop); await syncNow(laptop); await syncNow(page);
  t.eq(Object.values((await data(page)).entries).flat().find(m => m.name === 'Kabanosy')?.kcal, 999, 'deleted here while it is being changed there: the changed meal stays');
  t.eq(b.problems, [], 'no script errors');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s.log().slice(-1500)); }
await b.close(); await s.stop(); t.end();
