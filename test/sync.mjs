/* Two separate browsers ("phone" and "laptop") on one account. */
import { startServer, suite } from './server.mjs';
import { openBrowser, logIn, ready, tab, noSheet, syncNow, data, shot, saveProfile, addMeal, weigh, meals } from './browser.mjs';

const t = suite('sync'), s = await startServer(+process.argv[2] || 8820), b = await openBrowser();
const today = p => p.evaluate(() => today());
try {
  const { page: phone, context: phoneCtx } = await b.device('phone'), { page: laptop, context: laptopCtx } = await b.device('laptop');

  console.log('login page');
  await phone.goto(s.url + '/');
  t.ok(phone.url().endsWith('/login'), 'opening the app shows the login page');
  await shot(phone, '1-login');
  await phone.fill('[name=username]', s.vars.LEDGER_USERNAME); await phone.fill('[name=password]', 'wrong wrong wrong'); await phone.click('button');
  t.ok(await phone.getByText('Wrong username or password.').isVisible(), 'a wrong password shows the error');
  await shot(phone, '2-login-wrong');
  await logIn(phone, s); await ready(phone);
  t.ok(await phone.getByText('Your body').first().isVisible().catch(() => false) || await phone.locator('#s-prog.on').isVisible(), 'correct login opens the app; an empty account starts with the setup form');
  t.eq(await phone.evaluate(() => document.cookie), '', 'scripts cannot read the session cookie');

  console.log('sync between two browsers');
  await saveProfile(phone);
  await addMeal(phone, 'Lentil soup', 420, { fav: true });
  await weigh(phone, 89.4);
  await syncNow(phone);
  await logIn(laptop, s); await ready(laptop);
  const view = d => { d.favs.sort((x, y) => x.id < y.id ? -1 : 1).forEach(f => f.categories.sort()); return JSON.stringify(d, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v); };
  const [p1, l1] = [await data(phone), await data(laptop)];
  t.eq(view(l1), view(p1), 'the laptop shows exactly the same data as the phone');
  t.ok(l1.favs.length === 13 && l1.profile.tw === 80 && Object.values(l1.weighIns)[0] === 89.4, 'profile, 12 starter favourites + 1 own, weight are there', [l1.favs.length, l1.profile, l1.weighIns]);
  t.ok(await laptop.locator('#s-today.on').getByText('Lentil soup').first().isVisible(), 'the meal is on the screen of the laptop');
  await addMeal(laptop, 'Rye bread', 180);
  await laptop.waitForFunction(() => Cloud.status().waiting === 0);
  t.ok(true, 'a change is sent by itself after a moment');
  await syncNow(phone);
  t.ok(await phone.locator('#s-today').getByText('Rye bread').first().isVisible(), 'and appears on the phone without a reload');
  await tab(phone, 'activity');
  await phone.locator('#s-activity input[type=checkbox]').first().check({ force: true });
  await syncNow(phone); await syncNow(laptop);
  t.eq((await data(laptop)).activity, (await data(phone)).activity, 'activity follows too');
  await tab(phone, 'me'); await shot(phone, '3-favourites-top');
  await phone.locator('#cl-status').scrollIntoViewIfNeeded();
  t.ok(/Everything is in the cloud/.test(await phone.textContent('#cl-status')), 'the Account card says that everything is in the cloud');

  console.log('both devices change different things while offline');
  await phoneCtx.setOffline(true); await laptopCtx.setOffline(true);
  await addMeal(phone, 'Phone apple', 80); await addMeal(laptop, 'Laptop pear', 90);
  await phoneCtx.setOffline(false); await laptopCtx.setOffline(false);
  await syncNow(phone); await syncNow(laptop); await syncNow(phone);
  t.eq([(await meals(phone)).sort(), (await meals(laptop)).sort()], Array(2).fill(['Laptop pear', 'Lentil soup', 'Phone apple', 'Rye bread']), 'both have all meals');
  t.eq(await phone.evaluate(() => Cloud.conflicts().length), 0, 'that is not a conflict');

  console.log('both devices change the same thing');
  await phoneCtx.setOffline(true); await laptopCtx.setOffline(true);
  await weigh(phone, 88.8);
  await laptop.waitForTimeout(20);
  await weigh(laptop, 90.1);
  await phoneCtx.setOffline(false); await laptopCtx.setOffline(false);
  await syncNow(laptop); await syncNow(phone); await syncNow(laptop);
  const kg = async p => Object.values((await data(p)).weighIns)[0];
  t.eq([await kg(phone), await kg(laptop)], [90.1, 90.1], 'the later value is used on both, also when it was sent first');
  t.ok(/1 thing was different on another device/.test(await phone.textContent('#cloudbar.on')), 'a line at the top says so');
  await shot(phone, '4-bar');
  await phone.click('#cloudbar-b');
  const card = await phone.textContent('#clash-list');
  t.ok(/In use: 90.1 kg/.test(card) && /Other: 88.8 kg/.test(card), 'both values are shown', card);
  await phone.locator('#clash-card').scrollIntoViewIfNeeded(); await shot(phone, '5-conflict');
  await phone.click('[data-other]'); await syncNow(phone); await syncNow(laptop);
  t.eq([await kg(phone), await kg(laptop)], [88.8, 88.8], '"Use the other" brings the other value back on both devices');
  t.eq([await phone.evaluate(() => Cloud.conflicts().length), await laptop.evaluate(() => Cloud.conflicts().length)], [0, 0], 'and the question is gone on both');

  console.log('one edits, the other deletes');
  await phoneCtx.setOffline(true); await laptopCtx.setOffline(true);
  const editFav = async (p, name, kcal) => {
    await tab(p, 'me'); await p.locator('#me-favs [data-fav]').filter({ hasText: name }).click();
    if (kcal) { await p.fill('#fv-kcal', String(kcal)); await p.click('#fv-save'); } else await p.click('#fv-del');
    await noSheet(p);
  };
  await editFav(phone, 'Lentil soup', 555); await editFav(laptop, 'Lentil soup', null);
  await phoneCtx.setOffline(false); await laptopCtx.setOffline(false);
  await syncNow(phone); await syncNow(laptop); await syncNow(phone);
  const soup = async p => (await data(p)).favs.find(f => f.name === 'Lentil soup')?.kcal;
  t.eq([await soup(phone), await soup(laptop)], [555, 555], 'the edited favourite stays on both');
  await editFav(phone, 'Banana', null); await syncNow(phone); await syncNow(laptop);
  t.ok(!(await data(laptop)).favs.some(f => f.name === 'Banana'), 'a normal deletion reaches the other device');
  await laptop.reload(); await ready(laptop); await syncNow(laptop);
  t.ok(!(await data(laptop)).favs.some(f => f.name === 'Banana'), 'and the starter favourite does not come back');

  console.log('changes that arrive while typing');
  await tab(laptop, 'today'); await laptop.click('#b-add'); await laptop.click('#sheet-add .tabs button:last-child');
  await laptop.fill('#n-name', 'Half typed');
  await addMeal(phone, 'Arrives meanwhile', 50); await syncNow(phone); await syncNow(laptop);
  t.eq([await laptop.inputValue('#n-name'), (await meals(laptop)).includes('Arrives meanwhile')], ['Half typed', false], 'the open form is left alone');
  await laptop.fill('#n-kcal', '70'); await laptop.setChecked('#n-fav', false); await laptop.click('#n-save'); await noSheet(laptop);
  await laptop.waitForFunction(() => Object.values(db.entries).flat().some(m => m.name === 'Arrives meanwhile'));
  t.ok((await meals(laptop)).includes('Half typed'), 'after saving, both meals are there');
  await tab(laptop, 'prog'); await laptop.click('#b-editbody'); await laptop.fill('#f-tw', '77');
  await weigh(phone, 88.1); await syncNow(phone); await syncNow(laptop);
  t.eq([await laptop.inputValue('#f-tw'), await laptop.locator('#f-tw').isVisible()], ['77', true], 'the profile form keeps what was typed');
  await laptop.click('#b-save'); await syncNow(laptop); await syncNow(phone);
  t.eq([(await data(phone)).profile.tw, await kg(laptop)], [77, 88.1], 'and both changes are kept');

  console.log('session ends while the app is open');
  await s.sql('DELETE FROM sessions');
  await addMeal(phone, 'Logged while logged out', 60); await syncNow(phone);
  t.ok(/You are logged out/.test(await phone.textContent('#cloudbar.on')), 'a line at the top says it, the app keeps working');
  await phone.click('#cloudbar-b'); await phone.waitForURL('**/login'); await logIn(phone, s); await ready(phone); await syncNow(phone);
  await logIn(laptop, s); await ready(laptop); await syncNow(laptop);
  t.ok((await meals(laptop)).includes('Logged while logged out'), 'after logging in again, the entry made meanwhile is sent');

  console.log('erase everything');
  phone.on('dialog', d => d.accept());
  await tab(phone, 'me'); await phone.click('#b-reset'); await syncNow(phone); await syncNow(laptop);
  const gone = await data(laptop);
  t.eq([gone.profile, Object.values(gone.entries).flat().length, gone.favs.length, Object.keys(gone.weighIns).length], [null, 0, 0, 0], 'erases the other device too');
  t.eq((await s.sql("SELECT COUNT(*) AS n FROM records WHERE v IS NOT NULL AND k NOT LIKE 'settings/%'"))[0].n, 0, 'and the cloud');

  t.eq(b.problems, [], 'no script errors in either browser');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(b.problems, s.log().slice(-1500)); }
await b.close(); await s.stop(); t.end();
