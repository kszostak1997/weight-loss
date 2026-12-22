/* Data from before the login: same address, another address, backup files.
   Uses the last version of the app without a login, taken from git. */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, noSheet, syncNow, data, shot, saveProfile, addMeal, weigh, meals } from './browser.mjs';

const OLD = '0bfad5f', ROOT = resolve(import.meta.dirname, '..');
const PORT = +process.argv[2] || 8840, t = suite('olddata'), b = await openBrowser();
const TYPES = { html: 'text/html', js: 'text/javascript', png: 'image/png', webmanifest: 'application/json' };
const oldSite = createServer((q, r) => {
  const f = q.url === '/' ? 'index.html' : q.url.slice(1);
  try { const body = execFileSync('git', ['show', `${OLD}:ledger/${f}`], { cwd: ROOT, maxBuffer: 1e7, stdio: ['ignore', 'pipe', 'ignore'] }); r.setHeader('Content-Type', TYPES[f.split('.').pop()] || 'text/plain'); r.end(body); }
  catch { r.statusCode = 404; r.end(); }
});
await new Promise(ok => oldSite.listen(PORT, ok));
let s, other;
try {
  console.log('fill the old version by hand');
  const { page, context } = await b.device('phone');
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForSelector('#s-prog.on');
  await saveProfile(page); await addMeal(page, 'Old dinner', 700, { fav: true }); await addMeal(page, 'Old snack', 150); await weigh(page, 88);
  await tab(page, 'me');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#b-export')]);
  const before = await page.evaluate(() => localStorage.getItem('ledger-v2')), old = JSON.parse(before);
  await page.waitForFunction(() => navigator.serviceWorker.controller || navigator.serviceWorker.ready);
  t.ok(old.favs.length === 13 && Object.values(old.entries).flat().length === 2, 'the old app saved a profile, 2 meals, 1 weight, 13 favourites');

  console.log('the new version appears at the same address');
  await new Promise(ok => { oldSite.close(ok); oldSite.closeAllConnections(); });
  s = await startServer(PORT); s.dir;
  writeFileSync(join(s.dir, 'backup.json'), readFileSync(await file.path()));
  const backup = join(s.dir, 'backup.json');
  await page.goto(s.url + '/'); await page.waitForURL('**/login');
  t.ok(true, 'the old installed version gives way to the login page');
  await logIn(page, s); await ready(page);
  await page.waitForSelector('#sheet-old.on');
  const text = await page.textContent('#old-counts');
  t.ok(/Profileyes/.test(text) && /2 entries on 1 day/.test(text) && /Weigh-ins1/.test(text) && /Favourites13/.test(text), 'the app offers the old data and says what it found', text);
  await shot(page, '7-old-data');
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records"))[0].n, 0, 'nothing is uploaded without asking');
  await page.click('#sheet-old [data-close] >> nth=-1'); await noSheet(page); await page.reload(); await ready(page);
  await page.waitForSelector('#sheet-old.on');
  t.ok(true, '"Not now" keeps the offer for next time');
  let said = ''; page.on('dialog', d => { said = d.message(); d.accept(); });
  await page.click('#b-oldup'); await noSheet(page);
  t.ok(/items added/.test(said) && !/Could not|different/.test(said), 'upload reports the result', said);
  const now = await data(page), strip = l => l.map(({ at, ...x }) => x);
  const byId = l => [...l].sort((x, y) => x.id < y.id ? -1 : 1).map(f => ({ ...f, categories: [...f.categories].sort() }));
  const same = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
  t.eq(same([now.profile, now.weighIns, Object.values(now.entries).map(strip)]), same([old.profile, old.weighIns, Object.values(old.entries)]), 'profile, weights and meals (also their order) are identical to the old data');
  const f = l => byId(l).map(x => [x.id, x.name, x.kcal, x.protein, x.note, x.categories, x.uses]);
  t.eq(f(now.favs), f(old.favs), 'all favourites are identical, none doubled');
  t.eq(await page.evaluate(() => localStorage.getItem('ledger-v2')), before, 'the old copy in the browser is unchanged, byte for byte');
  await page.reload(); await ready(page);
  t.eq(await page.locator('#sheet-old.on').count(), 0, 'it does not ask again');

  console.log('repeat and merge');
  await tab(page, 'me');
  const count = async () => (await s.sql('SELECT COUNT(*) AS n FROM records WHERE v IS NOT NULL'))[0].n, n0 = await count();
  const restore = async (p, path) => { said = ''; await tab(p, 'me'); await p.setInputFiles('#f-file', path); for (let i = 0; i < 100 && !said; i++) await p.waitForTimeout(50); return said; };
  await restore(page, backup);
  t.ok(/already in your account/.test(said) && await count() === n0, 'adding the backup of the same data changes nothing', [said, n0, await count()]);
  await weigh(page, 85); await syncNow(page); await restore(page, backup);
  t.ok(/1 item had a different value/.test(said) && Object.values((await data(page)).weighIns)[0] === 85, 'a newer value is not replaced by the backup, both are kept', said);

  console.log('a second device with its own old data');
  const { page: tablet } = await b.device('tablet');
  await tablet.goto(s.url + '/login');
  await tablet.evaluate(() => localStorage.setItem('ledger-v1', JSON.stringify({ profile: { sex: 'f', age: 31, h: 180, w: 90, tw: 80, pace: -0.5 }, weights: [], favs: [{ id: 'q1', name: 'Tablet tea', kcal: 5, category: 'drinks', uses: 2 }, { id: 'q2', name: 'Banana', kcal: 105, note: 'medium', protein: 1, categories: ['snacks', 'breakfast'], uses: 9 }],
    entries: { '2026-02-01': [{ id: 'z1', name: 'Tablet cake', kcal: 400, t: '15:30' }, { name: 'No id', kcal: 50 }, { id: 'z3', kcal: 5 }], 'bad-date': [] } })));
  tablet.on('dialog', d => { said = d.message(); d.accept(); });
  await logIn(tablet, s); await ready(tablet);
  t.ok(/not in your account yet/.test(await tablet.textContent('#cloudbar.on')), 'an account that is already in use only shows a line at the top');
  await tablet.click('#cloudbar-b'); await tablet.click('#b-oldup'); await noSheet(tablet);
  const merged = await data(tablet);
  t.ok(['Old dinner', 'Old snack', 'Tablet cake', 'No id'].every(x => Object.values(merged.entries).flat().some(m => m.name === x)), 'meals of both devices are there, also one without an id', await meals(tablet));
  t.ok(/Could not be used: .*food on 2026-02-01/.test(said) && /bad-date/.test(said), 'what could not be used is named', said);
  const banana = merged.favs.filter(x => x.name === 'Banana');
  t.eq([banana.length, banana[0].uses, merged.favs.find(x => x.name === 'Tablet tea').categories], [1, 9, ['drinks']], 'the same favourite is not doubled, the old category format is understood');
  const clash = await tablet.evaluate(() => Cloud.conflicts().map(c => c.title));
  t.ok(clash.includes('Age') && clash.includes('Sex') && merged.profile.age === 30, 'a different profile is kept as a question, the account keeps its own', clash);

  console.log('another address: only the backup file');
  other = await startServer(PORT + 1);
  const { page: fresh } = await b.device('fresh');
  await logIn(fresh, other); await ready(fresh);
  fresh.on('dialog', d => { said = d.message(); d.accept(); });
  await restore(fresh, backup); await fresh.waitForFunction(() => db.profile);
  t.eq(f((await data(fresh)).favs), f(old.favs), 'the backup file gives the same favourites, without extra starter ones');
  t.eq([(await meals(fresh)).sort(), (await data(fresh)).profile.tw], [['Old dinner', 'Old snack'], 80], 'and the same meals and profile');
  const [again] = await Promise.all([fresh.waitForEvent('download'), fresh.click('#b-export')]);
  t.eq(Object.keys(JSON.parse(readFileSync(await again.path()))).sort(), Object.keys(old).sort(), 'a new backup has the same form as an old one');
  await fresh.route('**/api/sync', r => r.abort());
  await restore(fresh, backup);
  t.ok(/cannot be reached/.test(said), 'without a connection it says so', said);
  writeFileSync(join(s.dir, 'other.json'), '{"hello":1}');
  await fresh.setInputFiles('#f-file', join(s.dir, 'other.json'));
  t.ok(await fresh.getByText('That is not a Ledger backup').isVisible({ timeout: 3000 }).catch(() => false) || /not a Ledger backup/.test(await fresh.textContent('#toast')), 'another file is refused');

  console.log('deleting the old copy');
  await tab(page, 'me'); said = ''; await page.click('#b-olddel');
  t.ok(/Delete the old copy/.test(said) && await page.evaluate(() => localStorage.getItem('ledger-v2')) === null, 'only the button does it, after a question');
  t.eq(b.problems, [], 'no script errors');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s?.log().slice(-1500)); }
oldSite.close(); await b.close(); await s?.stop(); await other?.stop(); t.end();
