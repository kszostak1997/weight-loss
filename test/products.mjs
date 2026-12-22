/* Looking up shop products. Open Food Facts is replaced by a stand-in here, so
   the tests are repeatable and do not use their server. */
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, noSheet, syncNow, data, shot, saveProfile } from './browser.mjs';

const t = suite('products'), s = await startServer(+process.argv[2] || 8860), b = await openBrowser();
const HITS = [
  { code: '5900049003008', product_name: 'Riso waniliowe', brands: ['xx:lubella', 'xx:Maspex'], quantity: '200 g', product_quantity: 200, nutriments: { 'energy-kcal_100g': 105, proteins_100g: 3.1, fat_100g: 2.2, carbohydrates_100g: 18 } },
  { code: '5900049003015', product_name: 'Riso czekoladowe', brands: ['xx:Lubella'], quantity: '200 g', product_quantity: '200', nutriments: { 'energy-kcal_100g': 117.5, proteins_100g: 3.4, fat_100g: 2.9, carbohydrates_100g: 19 } },
  { code: '1', product_name: 'Big pasta', brands: ['xx:auchan'], quantity: '1 kg', product_quantity: 1000, serving_quantity: 80, nutriments: { 'energy-kj_100g': 1500, proteins_100g: 12, fat_100g: 1.5, carbohydrates_100g: 72 } },
  { code: '2', product_name: 'No numbers', nutriments: {} }, { code: '3', nutriments: { 'energy-kcal_100g': 5 } }, { code: '4' },
  { code: '5', product_name: '<img src=x onerror=alert(1)>', brands: ['<b>'], nutriments: { 'energy-kcal_100g': '50', fat_100g: 'x' } },
];
try {
  const { page, context } = await b.device('phone');
  const asked = []; let answer = () => ({ hits: HITS });
  await context.route('https://search.openfoodfacts.org/**', r => {
    asked.push({ q: new URL(r.request().url()).searchParams.get('q'), headers: r.request().headers() });
    const a = answer();
    return typeof a === 'number' ? r.fulfill({ status: a, headers: { 'access-control-allow-origin': '*' }, body: 'busy' }) : a === null ? r.abort() : r.fulfill({ json: a, headers: { 'access-control-allow-origin': '*' } });
  });
  const search = async q => { await page.fill('#pf-q', q); await page.click('#pf-go'); await page.waitForFunction(() => !document.getElementById('pf-go').disabled); };
  const result = name => page.locator('#pf-results [data-product]').filter({ hasText: name });
  const fav = async name => (await data(page)).favs.find(f => f.name === name);
  await logIn(page, s); await ready(page); await saveProfile(page);

  console.log('a new entry from a product');
  await page.click('#b-add'); await page.click('#sheet-add .tabs button:last-child'); await page.click('#n-find');
  t.eq(asked.length, 0, 'nothing is sent before a search');
  await page.type('#pf-q', 'lubella riso');
  t.eq(asked.length, 0, 'and nothing while typing');
  await page.press('#pf-q', 'Enter'); await result('waniliowe').waitFor();
  t.eq(asked.map(a => a.q), ['("lubella" OR brands:"xx:lubella" OR brands:"xx:Lubella") ("riso" OR brands:"xx:riso" OR brands:"xx:Riso") countries:"en:poland"'], 'Enter searches names and brands of products sold in Poland');
  t.ok(!asked[0].headers.cookie && !asked[0].headers.referer, 'no cookie and no address of the app go along', asked[0].headers);
  const list = await page.locator('#pf-results .fav').allTextContents();
  t.eq([list.length, list[1]], [4, 'Riso czekoladoweLubella · 200 g · P 3.4 · F 2.9 · C 19 g118'], 'results have name, brand, size and numbers; useless ones are left out');
  t.eq(await page.locator('#pf-results img').count(), 0, 'text from the database is never run as code');
  await shot(page, 'p1-results');
  await result('waniliowe').click();
  t.eq([await page.inputValue('#pf-grams'), await page.textContent('#pf-total'), await page.textContent('#pf-macros')], ['200', '210kcal', 'P 6.2 · F 4.4 · C 36 g'], 'a small pack is the first choice for the portion');
  await shot(page, 'p2-portion');
  await page.fill('#pf-grams', '150');
  t.eq(await page.textContent('#pf-total'), '158kcal', 'another portion is calculated at once');
  await page.locator('#pf-quick button').filter({ hasText: 'Whole pack' }).click(); await page.click('#pf-use');
  await page.waitForSelector('#sheet-add.on');
  t.eq([await page.inputValue('#n-name'), await page.inputValue('#n-kcal'), await page.inputValue('#n-fat')], ['Riso waniliowe', '210', '4.4'], 'back in the form, filled in');
  await page.click('#n-save'); await noSheet(page);
  const m = Object.values((await data(page)).entries).flat().pop(), f = await fav('Riso waniliowe');
  t.eq([m.name, m.kcal, m.protein, m.fat, m.carbs, f.note, f.kcal], ['Riso waniliowe', 210, 6.2, 4.4, 36, '200 g', 210], 'logged, and saved as a favourite with its portion');

  console.log('variants from products');
  await tab(page, 'me'); await page.locator('#me-favs [data-fav]').filter({ hasText: 'Riso waniliowe' }).click();
  await page.fill('#fv-name', 'Lubella riso');
  await page.click('#fv-findvar'); await result('czekoladowe').waitFor();
  t.eq(asked.length, 1, 'the last results are still there, no new search');
  await page.goBack(); await page.waitForSelector('#sheet-fav.on');
  t.eq(await page.inputValue('#fv-name'), 'Lubella riso', 'the back button returns to the form, nothing typed is lost');
  await page.click('#fv-findvar'); await result('czekoladowe').click(); await page.click('#pf-use'); await page.waitForSelector('#sheet-fav.on');
  await page.locator('.varrow .vn').first().fill('vanilla');
  await page.click('#fv-save'); await noSheet(page);
  t.eq([(await fav('Lubella riso')).code, ...(await fav('Lubella riso')).variants.map(v => v.code)], [undefined, '5900049003008', '5900049003015'], 'each variant keeps its own barcode');
  t.eq((await fav('Lubella riso')).variants.map(v => [v.name, v.kcal, v.protein, v.fat, v.carbs]), [['vanilla', 210, 6.2, 4.4, 36], ['Riso czekoladowe', 235, 6.8, 5.8, 38]], 'the product is a second variant next to the first');
  await syncNow(page);
  t.eq(await page.evaluate(() => Cloud.status().refused), [], 'the server accepts it');

  console.log('a new favourite from a product');
  await page.click('#b-newfav'); await page.click('#fv-find'); await result('Big pasta').click();
  t.eq([await page.inputValue('#pf-grams'), await page.textContent('#pf-total')], ['80', '287kcal'], 'a given serving is the first choice, kJ are converted');
  await page.click('#pf-use'); await page.waitForSelector('#sheet-fav.on'); await page.click('#fv-save'); await noSheet(page);
  t.eq([(await fav('Big pasta')).kcal, (await fav('Big pasta')).note], [287, '80 g'], 'saved');

  await page.click('#b-newfav'); await page.fill('#fv-name', 'Cola zero'); await page.fill('#fv-kcal', '0'); await page.click('#fv-save'); await noSheet(page);
  t.eq((await fav('Cola zero')).kcal, 0, 'a favourite can have 0 kcal');

  console.log('while another device changes something');
  await page.click('#b-newfav'); await page.fill('#fv-name', 'Half typed'); await page.click('#fv-find');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('ledger-cloud')); s.recs['weighIn/2026-01-01'] = ['77', 1]; localStorage.setItem('ledger-cloud', JSON.stringify(s)); });
  await syncNow(page); await page.goBack(); await page.waitForSelector('#sheet-fav.on');
  t.eq(await page.inputValue('#fv-name'), 'Half typed', 'the form below stays as it was');

  console.log('barcode, shop, strange words');
  await page.click('#fv-find'); await search('5900049 003008'); await page.waitForSelector('#pf-one', { state: 'visible' }); await page.click('#pf-back');
  t.eq(asked.at(-1).q, 'code:5900049003008', 'a barcode is looked up as such');
  await page.fill('#pf-q', 'mleko (OR) "x" code:* 3,2%'); await page.click('#pf-shops [data-v=auchan]'); await page.waitForTimeout(100);
  const w = (...l) => l.map(x => `("${x}" OR brands:"xx:${x}" OR brands:"xx:${x[0].toUpperCase() + x.slice(1)}")`).join(' ');
  t.eq(asked.at(-1).q, w('mleko', 'or', 'x', 'code', '3,2%') + ' (stores:"auchan" OR stores:"Auchan" OR brands:"xx:auchan" OR brands:"xx:Auchan") countries:"en:poland"', 'a shop limits the search, special characters cannot break it');

  console.log('when it does not work');
  const freshMinute = () => page.evaluate(() => { productCalls = []; });      // the app allows 9 searches a minute
  await freshMinute();
  const box = () => page.textContent('#pf-results');
  answer = () => ({ hits: [] }); await search('abc'); t.ok(/Many products have no shop/.test(await box()), 'no result with a shop: says what to try');
  await page.click('#pf-shops [data-v=""]'); await page.waitForFunction(() => !document.getElementById('pf-go').disabled && /Polish letters/.test(document.getElementById('pf-results').textContent));
  t.eq(asked.at(-1).q, '"abc"', 'no result at all: a second search in all countries'); await page.click('#pf-shops [data-v=kaufland]'); await page.waitForTimeout(150);
  t.ok(/K-Classic/.test(asked.at(-1).q), 'Kaufland includes its own brand');
  answer = () => 503; await search('abd'); t.ok(/busy/.test(await box()), 'their server is busy');
  answer = () => null; await search('abe'); t.ok(/Check your connection/.test(await box()), 'no connection');
  answer = () => ({ nonsense: 1 }); await search('abf'); t.ok(/Nothing found/.test(await box()), 'a strange answer');
  answer = () => ({ hits: HITS }); await search('abe'); t.eq(await page.locator('#pf-results .fav').count(), 4, 'a failed search can be repeated');
  const n = asked.length; await search('abe'); t.eq(asked.length, n, 'the same search is not sent twice');
  await freshMinute(); const before = asked.length;
  for (let i = 0; i < 11; i++) await search('many' + i);
  t.ok(asked.length === before + 9 && /Wait a minute/.test(await box()), 'never more than 9 searches a minute', [asked.length, await box()]);
  t.eq(b.problems, [], 'no script errors');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s.log().slice(-1500)); }
await b.close(); await s.stop(); t.end();
