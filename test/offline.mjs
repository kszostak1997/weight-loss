/* Offline use, two tabs, logout, and the record format itself. */
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, syncNow, data, shot, saveProfile, addMeal, weigh, meals } from './browser.mjs';

const t = suite('offline'), s = await startServer(+process.argv[2] || 8830), b = await openBrowser();
try {
  const { page, context } = await b.device('phone');
  await logIn(page, s); await ready(page); await saveProfile(page); await addMeal(page, 'Before', 100); await syncNow(page);
  await page.waitForFunction(async () => (await (await caches.open('ledger-shell-2')).keys()).length === 5 && navigator.serviceWorker.controller);

  console.log('offline');
  await context.setOffline(true);
  await page.reload(); await ready(page);
  t.ok((await meals(page)).includes('Before'), 'the app opens offline with its data');
  await addMeal(page, 'Offline meal', 200);
  await tab(page, 'me');
  t.ok(/Offline/.test(await page.textContent('#cl-status')) || /Sending/.test(await page.textContent('#cl-status')), 'the Account card says so', await page.textContent('#cl-status'));
  await page.goto(s.url + '/index.html'); await ready(page);
  t.eq(await meals(page), ['Before', 'Offline meal'], 'the start address of the Android app works offline, the meal is still there');
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE v LIKE '%Offline meal%'"))[0].n, 0, 'the meal is not in the cloud yet');
  await context.setOffline(false);
  await page.waitForFunction(() => Cloud.status().waiting === 0);
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE v LIKE '%Offline meal%'"))[0].n, 1, 'back online it is sent without doing anything');
  await s.down();
  await addMeal(page, 'Server is down', 300); await page.reload(); await ready(page);
  t.ok((await meals(page)).includes('Server is down'), 'the app also opens and saves while the server is down');
  await s.up(s.vars); await syncNow(page);
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE v LIKE '%Server is down%'"))[0].n, 1, 'and sends it later');

  console.log('two tabs of one browser');
  const two = await context.newPage();
  await two.goto(s.url + '/'); await ready(two);
  await addMeal(two, 'From tab two', 10); await addMeal(page, 'From tab one', 20);
  await page.waitForFunction(() => Object.values(db.entries).flat().length === 5); await two.waitForFunction(() => Object.values(db.entries).flat().length === 5);
  t.ok(true, 'both tabs show both meals');
  await syncNow(page); await syncNow(two);
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE k LIKE 'entry/%' AND v IS NOT NULL"))[0].n, 5, 'and so does the cloud');
  t.eq(await page.evaluate(() => Cloud.conflicts().length), 0, 'without a conflict');

  console.log('the database is replaced');
  await s.sql('DELETE FROM records'); await s.sql("UPDATE meta SET seq = 0, epoch = 'new'");
  await syncNow(page);
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE k LIKE 'entry/%'"))[0].n, 5, 'the device sends everything it has again');
  t.eq((await meals(page)).length, 5, 'and loses nothing itself');

  console.log('logout');
  let said = '';
  page.on('dialog', d => { said = d.message(); d.accept(); });
  await context.setOffline(true); await addMeal(page, 'Not sent', 5); await tab(page, 'me'); await page.click('#b-logout');
  await page.waitForTimeout(500);
  t.ok(/connection to log out.*not in the cloud yet/s.test(said) && (await meals(page)).includes('Not sent'), 'logging out offline with unsent changes is refused', said);
  await context.setOffline(false); await page.click('#b-logout'); await page.waitForURL('**/login');
  await two.waitForURL('**/login');
  t.ok(true, 'logout leads to the login page, in the other tab too');
  t.eq(await page.evaluate(async () => [localStorage.getItem('ledger-cloud'), await caches.has('ledger-shell-2'), (await fetch('api/sync', { method: 'POST', body: '{}' })).status]), [null, false, 401], 'the copy on the device is gone and the session is over');
  await context.setOffline(true); await page.goto(s.url + '/').catch(() => {});
  t.ok(/You are offline/.test(await page.content()), 'offline after logout shows no data');
  await context.setOffline(false);
  await logIn(page, s); await ready(page);
  t.eq((await meals(page)).length, 6, 'after logging in again everything is back');

  console.log('the first load breaks off half-way');
  const { page: slow } = await b.device('slow');
  await page.evaluate(async () => { for (let i = 0; i < 700; i++) { const d = '2025-' + String(1 + i % 12).padStart(2, '0') + '-10'; (db.entries[d] = db.entries[d] || []).push({ id: 'm' + i, name: 'M' + i, kcal: 5, at: i }); } save(); await Cloud.sync(); });
  let calls = 0;
  await slow.route('**/api/sync', r => ++calls === 2 ? r.abort() : r.continue());
  await logIn(slow, s);
  await slow.waitForSelector('#loading-b', { state: 'visible' });
  t.ok(await slow.getByText('Your account cannot be reached').isVisible(), 'half of the data is not shown, there is a "Try again" button');
  await shot(slow, '6-no-connection');
  await slow.click('#loading-b'); await ready(slow);
  t.eq((await meals(slow)).length, 706, 'trying again loads everything');

  console.log('record format');
  const same = await page.evaluate(() => {
    const pick = a => a[Math.floor(Math.random() * a.length)], id = () => Math.random().toString(36).slice(2, 9), n = m => Math.floor(Math.random() * m) + 1;
    const day = () => new Date(Date.UTC(2026, 0, n(300))).toISOString().slice(0, 10), bad = [];
    const sorted = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
    for (let round = 0; round < 200; round++) {
      const d = Cloud.empty();
      d.profile = { sex: pick(['m', 'f']), age: n(90), h: n(200), w: n(150), tw: n(150), pace: pick([-0.5, 0, 0.25]), proteinPerKg: 1.8 };
      for (let i = n(8); i; i--) (d.entries[day()] = d.entries[day()] || []).push({ id: id(), name: pick(['Łosoś 🐟', '<b>x</b>', "O'Neil \"q\"", 'a/b']), kcal: n(900), protein: n(50), fat: n(400) / 10, carbs: n(100), t: '12:0' + n(9), at: n(1e9) });
      for (let i = n(5); i; i--) d.weighIns[day()] = n(1000) / 10 + 40;
      for (let i = n(5); i; i--) d.activity[day()] = { ex: { squat: true }, steps: n(20000) };
      for (let i = n(4); i; i--) (d.customEx[day()] ||= []).push({ id: id(), name: 'Walk', kcal: n(300), at: n(1e9) });
      for (let i = n(4); i; i--) d.exFavs.push({ id: id(), name: 'Pull-up', kcal: 1.5, byCount: true, unit: 'reps', uses: n(5) });
      for (let i = n(4); i; i--) d.favs.push({ id: id(), name: 'Fav', kcal: n(500), protein: 0, note: '', categories: ['main', 'snacks'], uses: n(3) - 1,
        ...(i % 2 ? { variants: [1, 2, 3].map(x => ({ id: id(), name: 'Łagodny ' + x, kcal: n(300) - 1, protein: n(20), fat: 0, carbs: 0.1, uses: n(4) - 1 })) } : {}) });
      d.seen['over:' + day()] = 1; d.seen['ms:25'] = 1;
      Object.keys(d.entries).forEach(k => { if (!d.entries[k].length) delete d.entries[k]; });
      const recs = o => Object.fromEntries(Object.entries(Cloud.explode(o)).map(([k, v]) => [k, [v, 0]]));
      const back = Cloud.implode(recs(d));
      const order = o => { o.favs.sort((a, b) => a.id < b.id ? -1 : 1); o.exFavs.sort((a, b) => a.id < b.id ? -1 : 1); [o.entries, o.customEx].forEach(l => Object.values(l).forEach(x => x.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)))); return sorted(o); };
      if (order(back) !== order(d)) bad.push([order(back), order(d)]);
    }
    return bad.slice(0, 1);
  });
  t.eq(same, [], '200 random data sets survive splitting and joining unchanged');
  t.eq(b.problems, [], 'no script errors');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s.log().slice(-1500)); }
await b.close(); await s.stop(); t.end();
