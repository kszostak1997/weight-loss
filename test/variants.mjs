/* Favourites with variants: make, pick, search, sync, clash, backup. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, noSheet, syncNow, data, shot, saveProfile } from './browser.mjs';

const t = suite('variants'), s = await startServer(+process.argv[2] || 8850), b = await openBrowser();
const favs = async p => (await data(p)).favs;
const fav = async (p, name) => (await favs(p)).find(f => f.name === name);
const short = f => f.variants.map(v => [v.name, v.kcal, v.protein, v.fat, v.carbs]);
const row = (p, i) => p.locator('#fv-vars .varrow').nth(i);
const cell = (p, i, f) => row(p, i).locator(`[data-f=${f}]`);
const fill = async (p, i, name, ...numbers) => { await row(p, i).locator('.vn').fill(name); for (const [j, f] of ['kcal', 'protein', 'fat', 'carbs'].entries()) if (numbers[j] != null) await cell(p, i, f).fill(String(numbers[j])); };
const edit = async (p, name) => { await tab(p, 'me'); await p.locator('#me-favs [data-fav]').filter({ hasText: name }).first().click(); };
const pick = async (p, name) => { await tab(p, 'today'); await p.click('#b-add'); await p.locator('#add-favs [data-fav]').filter({ hasText: name }).first().click(); };
const toast = p => p.textContent('#toast');
const lastMeal = async p => { const m = Object.values((await data(p)).entries).flat().pop(); return [m.name, m.kcal, m.protein, m.fat, m.carbs]; };
try {
  const { page: phone, context: phoneCtx } = await b.device('phone'), { page: laptop, context: laptopCtx } = await b.device('laptop');
  await logIn(phone, s); await ready(phone); await saveProfile(phone);

  console.log('a new favourite with variants');
  await tab(phone, 'me'); await phone.click('#b-newfav');
  await phone.fill('#fv-name', 'Lubella riso');
  await phone.click('#fv-addvar'); await fill(phone, 0, 'vanilla', 210, 6, 4.5, 36.2);
  await phone.click('#fv-addvar'); await fill(phone, 1, 'chocolate', 235, 7, 6, 38);
  await phone.click('#fv-addvar'); await fill(phone, 2, 'strawberry', 205);
  t.ok(!(await phone.locator('#fv-kcal').isVisible()), 'with variants, the single kcal field is hidden');
  await phone.click('#fv-addvar');
  await phone.click('#fv-save'); await noSheet(phone);
  t.eq(short(await fav(phone, 'Lubella riso')), [['vanilla', 210, 6, 4.5, 36.2], ['chocolate', 235, 7, 6, 38], ['strawberry', 205, 0, 0, 0]], 'saved with its three variants, the empty row is ignored');
  const line = await phone.locator('#me-favs [data-fav]').filter({ hasText: 'Lubella' }).textContent();
  t.ok(/3 variants · vanilla, chocolate, strawberry/.test(line) && /205–235/.test(line), 'the list shows the variants and the kcal range', line);

  console.log('an existing favourite gets variants');
  await edit(phone, 'Coffee with milk'); await phone.fill('#fv-name', 'Coffee'); await phone.click('#fv-addvar');
  t.eq([await phone.locator('#fv-vars .varrow').count(), await cell(phone, 0, 'kcal').inputValue(), await cell(phone, 0, 'protein').inputValue()], [2, '45', '2'], 'its kcal and protein become the first variant');
  await fill(phone, 1, 'black', 0);
  await phone.click('#fv-save');
  t.ok(/Each variant needs a name/.test(await toast(phone)) && await phone.locator('#sheet-fav.on').count() === 1, 'a variant without a name is not accepted');
  await row(phone, 0).locator('.vn').fill('with milk');
  await phone.click('#fv-addvar'); await fill(phone, 2, 'milk and sugar', 65, 2, 1.5, 9.8);
  await shot(phone, 'v1-editor');
  await phone.click('#fv-save'); await noSheet(phone);
  t.eq(short(await fav(phone, 'Coffee')), [['with milk', 45, 2, 0, 0], ['black', 0, 0, 0, 0], ['milk and sugar', 65, 2, 1.5, 9.8]], 'saved, also a variant with 0 kcal');

  console.log('logging one');
  await pick(phone, 'Coffee');
  t.eq(await phone.locator('#pt-vars button.on').textContent(), 'with milk45 kcal · P 2 g', 'the picker shows the variants, one is chosen already');
  await phone.locator('#pt-vars button').filter({ hasText: 'milk and sugar' }).click();
  await phone.locator('#pt-quick button').filter({ hasText: '2×' }).click();
  t.ok(/^130/.test(await phone.textContent('#pt-total')), 'the total follows variant and portion', await phone.textContent('#pt-total'));
  t.eq(await phone.textContent('#pt-macros'), 'P 4 · F 3 · C 20 g', 'with protein, fat and carbs');
  await shot(phone, 'v2-picker');
  await phone.click('#pt-add'); await noSheet(phone);
  t.eq(await lastMeal(phone), ['Coffee, milk and sugar ×2', 130, 4, 3, 19.6], 'the log has name, kcal and macros of the variant');
  await pick(phone, 'Coffee');
  t.ok(/^milk and sugar/.test(await phone.locator('#pt-vars button.on').textContent()), 'the variant used most is chosen next time');
  await phone.click('#pt-add'); await noSheet(phone);

  console.log('fat and carbs');
  await phone.click('#b-add'); await phone.click('#sheet-add .tabs button:last-child');
  await phone.fill('#n-name', 'Skyr'); for (const [f, v] of Object.entries({ kcal: 96, protein: 16.5, fat: 0.3, carbs: 6.1 })) await phone.fill('#n-' + f, String(v));
  await phone.fill('#n-mult', '1.5'); await phone.click('#n-save'); await noSheet(phone);
  t.eq(await lastMeal(phone), ['Skyr', 144, 24.8, 0.5, 9.2], 'a new entry keeps them, scaled by the portion');
  const skyr = await fav(phone, 'Skyr');
  t.eq([skyr.kcal, skyr.protein, skyr.fat, skyr.carbs], [96, 16.5, 0.3, 6.1], 'and so does its favourite, for one portion');
  t.eq([await phone.textContent('#t-protein'), await phone.textContent('#t-fat'), await phone.textContent('#t-carbs')], ['31g of 162 g', '5g', '39g'], 'the Today screen adds them up');
  t.ok(/P 25 · F 0.5 · C 9.2 g/.test(await phone.locator('#s-today .meal').filter({ hasText: 'Skyr' }).textContent()), 'the log shows them under the meal');
  await phone.locator('#t-carbs').scrollIntoViewIfNeeded(); await shot(phone, 'v3-today');

  console.log('search');
  await phone.click('#b-add'); await phone.click('#sheet-add .tabs button:first-child'); await phone.fill('#fav-search', 'choc');
  t.eq(await phone.locator('#add-favs [data-fav]').count(), 1, 'a variant name finds the favourite');
  await phone.locator('#add-favs [data-fav]').click();
  t.ok(/^chocolate/.test(await phone.locator('#pt-vars button.on').textContent()), 'and that variant is chosen');

  console.log('a new variant while logging');
  await phone.click('#pt-newvar'); await fill(phone, 3, 'pistachio', 240, 8); await phone.click('#fv-save');
  await phone.waitForSelector('#sheet-portion.on');
  t.ok(/^pistachio/.test(await phone.locator('#pt-vars button.on').textContent()), 'after saving, the picker is back with the new variant chosen');
  await phone.click('#pt-add'); await noSheet(phone);
  t.eq(await lastMeal(phone), ['Lubella riso, pistachio', 240, 8, 0, 0], 'one tap logs it');
  await pick(phone, 'Apple');
  t.ok(!(await phone.locator('#pt-vars').isVisible()), 'a favourite without variants looks as before');
  await phone.click('#pt-add'); await noSheet(phone);
  t.eq((await lastMeal(phone)).slice(0, 2), ['Apple', 80], 'and logs as before');

  console.log('two devices');
  await syncNow(phone);
  t.eq(await phone.evaluate(() => Cloud.status().refused), [], 'the server accepts everything');
  await logIn(laptop, s); await ready(laptop);
  const same = l => JSON.stringify([...l].sort((x, y) => x.id < y.id ? -1 : 1).map(f => [f.id, f.name, f.kcal, f.protein, f.fat, f.carbs, f.uses, (f.variants || []).map(v => [v.id, v.name, v.kcal, v.protein, v.fat, v.carbs, v.uses])]));
  t.eq(same(await favs(laptop)), same(await favs(phone)), 'the laptop has the same variants, also how often each was used');
  await edit(laptop, 'Lubella'); await row(laptop, 0).locator('.del').click(); await laptop.click('#fv-save'); await noSheet(laptop);
  await syncNow(laptop); await syncNow(phone);
  t.eq((await fav(phone, 'Lubella riso')).variants.map(v => v.name), ['chocolate', 'strawberry', 'pistachio'], 'a removed variant disappears on the phone');
  t.ok(Object.values((await data(phone)).entries).flat().some(m => m.name === 'Lubella riso, pistachio'), 'meals that were logged stay');
  await phoneCtx.setOffline(true); await laptopCtx.setOffline(true);
  await edit(phone, 'Coffee'); await phone.click('#fv-addvar'); await fill(phone, 3, 'oat milk', 55, 1); await phone.click('#fv-save'); await noSheet(phone);
  await laptop.waitForTimeout(20);
  await edit(laptop, 'Coffee'); await laptop.click('#fv-addvar'); await fill(laptop, 3, 'espresso', 3); await laptop.click('#fv-save'); await noSheet(laptop);
  await phoneCtx.setOffline(false); await laptopCtx.setOffline(false);
  await syncNow(phone); await syncNow(laptop); await syncNow(phone);
  await tab(phone, 'me');
  const card = await phone.textContent('#clash-list');
  t.ok(/In use: Coffee.*espresso 3 kcal/.test(card) && /Other: Coffee.*oat milk 55 kcal/.test(card), 'both changed the same favourite offline: both versions are shown with their variants', card);

  console.log('back to a plain favourite');
  await edit(laptop, 'Lubella');
  for (let i = 0; i < 3; i++) await row(laptop, 0).locator('.del').click();
  t.eq([await laptop.locator('#fv-kcal').isVisible(), await laptop.inputValue('#fv-kcal')], [true, '240'], 'without variants the single kcal field is back, filled with the last one');
  await laptop.click('#fv-save'); await noSheet(laptop);
  const plain = await fav(laptop, 'Lubella riso');
  t.eq([plain.kcal, plain.protein, 'variants' in plain], [240, 8, false], 'saved as a plain favourite');

  console.log('backup');
  await tab(phone, 'me');
  const [file] = await Promise.all([phone.waitForEvent('download'), phone.click('#b-export')]);
  const backup = JSON.parse(readFileSync(await file.path())), path = join(s.dir, 'b.json');
  backup.favs.push({ id: 'bad1', name: 'Broken', kcal: 10, variants: [{ id: '<b>', name: '<img src=x onerror=alert(1)>', kcal: '7' }, { kcal: 3 }, 'x'] });
  writeFileSync(path, JSON.stringify(backup));
  let said = ''; phone.on('dialog', d => { said = d.message(); d.accept(); });
  await phone.click('#b-reset'); await syncNow(phone);
  t.eq((await favs(phone)).length, 0, 'everything erased');
  said = ''; await phone.setInputFiles('#f-file', path); for (let i = 0; i < 100 && !said; i++) await phone.waitForTimeout(50);
  t.eq(short(await fav(phone, 'Coffee')).length, 4, 'the backup brings the variants back');
  t.ok(/a variant of Broken/.test(said), 'broken variants in a file are left out and named', said);
  await tab(phone, 'me'); await phone.locator('#me-favs [data-fav]').filter({ hasText: 'Broken' }).click();
  t.eq([await phone.locator('#me-favs img').count(), await phone.locator('#fv-vars .varrow').count()], [0, 1], 'text from a file is never run as code');
  t.eq(b.problems, [], 'no script errors');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s.log().slice(-1500)); }
await b.close(); await s.stop(); t.end();
