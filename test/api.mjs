/* The Worker over plain HTTP: login, limits, locked endpoints, sync rules. */
import { startServer, client, suite, throwaway } from './server.mjs';
import { addressBucket } from '../worker/auth.js';

const t = suite('api'), PORT = +process.argv[2] || 8810;
const s = await startServer(PORT);
const { LEDGER_USERNAME: USER, LEDGER_PASSWORD: PASS } = s.vars;
let n = 0;
const from = () => client(s.url, `198.51.100.${++n}`);
const op = (k, v, base = 0, time = Date.now()) => [k, v === null ? null : JSON.stringify(v), base, time];
const meal = (id, name, kcal = 100) => ({ id, name, kcal });

try {
  console.log('locked without a session');
  const anon = from();
  for (const p of ['/', '/index.html']) { const r = await anon.get(p); t.ok(r.status === 303 && r.headers.get('location') === '/login', `GET ${p} goes to the login page`, r.status); }
  for (const p of ['/sync.js', '/README.md', '/api/sync', '/api/logout', '/api/anything', '/nothing', '/%2e%2e/worker/auth.js', '//index.html', '/INDEX.HTML', '/index'])
    { const r = await anon.get(p); t.ok(r.status === 401 && !/ledger-cloud|kcal/i.test(r.text), `GET ${p} is refused`, r.status); }
  for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) { const r = await anon.req(m, '/api/sync', '{}'); t.eq(r.status, 401, `${m} /api/sync is refused`); }
  t.eq((await anon.req('POST', '/api/logout', '{}')).status, 401, 'POST /api/logout is refused');
  anon.cookie = '__Host-ledger=' + 'a'.repeat(64);
  t.eq((await anon.sync({})).status, 401, 'an invented session cookie is refused');
  anon.cookie = '';
  for (const p of ['/.well-known/assetlinks.json', '/manifest.webmanifest', '/sw.js', '/icon-192.png', '/icon-512.png', '/icon-512-mask.png'])
    t.eq((await anon.get(p)).status, 200, `GET ${p} is public (needed before login)`);

  console.log('login');
  const a = from();
  const page = await a.get('/login');
  t.ok(page.status === 200 && /name="password"/.test(page.text) && !/<script/.test(page.text), 'login page loads and has no script');
  t.ok(!page.text.includes(USER) && !page.text.includes(PASS), 'login page does not contain the username or password');
  const wrongPass = await a.login(USER, 'x'.repeat(20)), wrongUser = await a.login('nobody', PASS), empty = await a.login('', '');
  t.eq([wrongPass.status, wrongUser.status, empty.status], [401, 401, 401], 'wrong password, wrong username and empty form: 401');
  t.ok(wrongPass.text === wrongUser.text && wrongUser.text === empty.text && /Wrong username or password/.test(wrongPass.text), 'all three show exactly the same page');
  t.ok(!wrongPass.set, 'a failed login sets no cookie');
  t.eq((await a.login(USER.toUpperCase(), PASS)).status, 401, 'username is case-sensitive');
  const good = await a.login(USER, PASS);
  t.ok(good.status === 303 && good.headers.get('location') === '/', 'correct login goes to the app', good.status);
  t.ok(/^__Host-ledger=[0-9a-f]{64}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/.test(good.set), 'cookie is HttpOnly, Secure, SameSite=Lax and expires after 30 days', good.set?.replace(/=[0-9a-f]{64}/, '=…'));
  t.eq((await a.sync({})).status, 200, 'data can be read with the session');
  const app = await a.get('/');
  t.ok(app.status === 200 && /id="loading"/.test(app.text), 'the app loads with the session');
  t.eq((await a.get('/index.html')).status, 200, '/index.html loads without a redirect');
  t.eq((await a.get('/README.md')).status, 404, 'README.md is not published');
  t.eq((await a.get('/login')).status, 303, 'login page sends a logged-in user to the app');
  t.ok(/frame-ancestors 'none'/.test(app.headers.get('content-security-policy')) && app.headers.get('x-frame-options') === 'DENY' && /no-cache/.test(app.headers.get('cache-control')), 'security headers are set');

  console.log('other websites');
  t.eq((await a.req('POST', '/api/sync', '{}', { Origin: 'https://evil.example' })).status, 403, 'POST from another origin is refused');
  t.eq((await a.req('POST', '/api/sync', '{}', { Origin: null })).status, 403, 'POST without an origin is refused');
  t.eq((await a.req('POST', '/login', new URLSearchParams({ username: USER, password: PASS }), { Origin: 'null' })).status, 403, 'login from another origin is refused');

  console.log('login limit');
  const b = from(), codes = [];
  for (let i = 0; i < 7; i++) codes.push((await b.login(USER, 'wrong-' + i)).status);
  t.eq(codes, [401, 401, 401, 401, 401, 429, 429], '5 wrong tries, then blocked');
  const late = await b.login(USER, PASS);
  t.ok(late.status === 429 && !late.set && /Wait 15 minutes/.test(late.text), 'while blocked, even the correct password is refused', late.status);
  t.eq((await a.sync({})).status, 200, 'devices that are already logged in keep working');
  const c = from();
  const burst = await Promise.all(Array.from({ length: 20 }, () => c.login(USER, 'burst')));
  t.eq(burst.filter(r => r.status === 401).length, 5, '20 tries at the same moment: only 5 are checked');
  await s.sql(`UPDATE attempts SET at = at - ${15 * 60000}`);
  t.eq((await b.login(USER, PASS)).status, 303, 'after 15 minutes the login works again');
  await s.sql('DELETE FROM attempts');
  const spread = await Promise.all(Array.from({ length: 110 }, (_, i) => client(s.url, `203.0.113.${i}`).login(USER, 'spread')));
  t.eq(spread.filter(r => r.status === 401).length, 100, '110 tries from 110 addresses: only 100 per hour are checked');
  await s.sql('DELETE FROM attempts');
  t.ok(addressBucket('2001:db8:1:2:aaaa::1') === addressBucket('2001:db8:1:2:bbbb:1:2:3') && addressBucket('2001:db8:1:3::1') !== addressBucket('2001:db8:1:2::1'), 'one IPv6 connection counts as one address');

  console.log('what the database holds');
  const dump = JSON.stringify([await s.sql('SELECT * FROM sessions'), await s.sql('SELECT * FROM attempts')]);
  t.ok(!dump.includes(PASS) && !dump.includes(USER) && !dump.includes(a.cookie.split('=')[1]) && !dump.includes('198.51'), 'no password, username, usable session or address in it');

  console.log('sync rules');
  let r = (await a.sync({ ops: [op('entry/2026-01-01/m1', meal('m1', 'Soup', 300)), op('weighIn/2026-01-01', 80)] })).json;
  t.eq([r.mine.length, r.cursor, r.rejected], [2, 2, []], 'device A stores a meal and a weight');
  const d = from(); await d.login(USER, PASS);
  const B = body => d.sync({ device: 'dev-b', ...body });
  r = (await B({})).json;
  t.eq(r.news.map(x => x[0]), ['entry/2026-01-01/m1', 'weighIn/2026-01-01'], 'device B receives both');
  const old = Date.now() - 60000;
  await a.sync({ ops: [op('weighIn/2026-01-01', 81, 2, old)] });
  r = (await B({ cursor: 2, ops: [op('weighIn/2026-01-01', 82, 2)] })).json;
  t.eq([r.mine[0][1], r.conflicts.map(x => x[2])], ['82', ['81']], 'both changed the weight: the later one is used, the other is kept');
  r = (await a.sync({ cursor: 3, ops: [op('weighIn/2026-01-01', 79, 3, old - 5)] })).json;
  t.eq([r.mine[0][1], r.conflicts.map(x => x[2]).sort()], ['82', ['79', '81']], 'an earlier change that arrives late does not replace a later one, and is kept');
  const id79 = r.conflicts.find(x => x[2] === '79')[0];
  r = (await a.sync({ cursor: r.cursor, resolve: [id79] })).json;
  t.eq(r.conflicts.map(x => x[2]), ['81'], 'a decided one disappears from the list');
  const rev = (await a.sync({})).json.news.find(x => x[0] === 'entry/2026-01-01/m1')[2];
  await a.sync({ ops: [op('entry/2026-01-01/m1', meal('m1', 'Soup, large', 450), rev)] });
  r = (await B({ ops: [op('entry/2026-01-01/m1', null, rev)] })).json;
  t.ok(/Soup, large/.test(r.mine[0][1]), 'one device edits, the other deletes: the entry stays', r.mine);
  const rev2 = r.mine[0][2];
  r = (await B({ ops: [op('entry/2026-01-01/m1', null, rev2)] })).json;
  t.eq(r.mine[0][1], null, 'a normal deletion works');
  r = (await a.sync({ ops: [op('entry/2026-01-01/m1', meal('m1', 'Soup, corrected', 460), rev2)] })).json;
  t.ok(/corrected/.test(r.mine[0][1]), 'deleted there, edited here: the edited entry comes back', r.mine);
  const both = await Promise.all([a.sync({ ops: [op('entry/2026-01-02/a1', meal('a1', 'A'))] }), B({ ops: [op('entry/2026-01-02/b1', meal('b1', 'B'))] })]);
  t.ok(both.every(x => x.status === 200), 'two devices add food at the same moment');
  const race = await Promise.all(Array.from({ length: 20 }, (_, i) => a.sync({ device: 'dev-' + i, ops: [op('weighIn/2026-02-02', 60 + i, 0, 1000 + i)] })));
  t.ok(race.every(x => x.status === 200), '20 devices change the same weight at the same moment');
  r = (await a.sync({})).json;
  const kept = [r.news.find(x => x[0] === 'weighIn/2026-02-02')[1], ...r.conflicts.filter(x => x[1] === 'weighIn/2026-02-02').map(x => x[2])].map(Number).sort((x, y) => x - y);
  t.eq(kept, Array.from({ length: 20 }, (_, i) => 60 + i), 'all 20 values still exist: 1 in use, 19 kept');
  t.eq(kept.length && r.news.find(x => x[0] === 'weighIn/2026-02-02')[1], '79', 'the latest of them is in use');
  t.ok(r.news.some(x => x[0] === 'entry/2026-01-02/a1') && r.news.some(x => x[0] === 'entry/2026-01-02/b1'), 'both meals from the same moment are there');
  r = (await a.sync({ device: 'x:import', ops: [op('weighIn/2026-02-02', 55, 0, 0)] })).json;
  t.ok(r.mine[0][1] === '79' && r.conflicts.some(x => x[2] === '55'), 'imported old data never replaces a value');

  console.log('bad input');
  const bad = [['profile/<script>', '1'], ['other/x', '1'], ['weighIn/2026-01-01', '"x"'], ['weighIn/2026-01-01b', '80'], ['entry/2026-01-01/q', '{"id":"other","name":"x","kcal":1}'],
    ['entry/2026-01-01/q', '{"id":"q","name":"x","kcal":1,"t":"<img src=x>"}'], ['entry/2026-01-01/q', 'nope'], ['entry/2026-01-01/q', JSON.stringify(meal('q', 'x'.repeat(5000)))]];
  for (const [k, v] of bad) { r = (await a.sync({ ops: [[k, v, 0, 1]] })).json; t.ok(r.rejected.length === 1 && r.mine.length <= 1, `refused with a reason: ${k} = ${v.slice(0, 45)}`, r.rejected); }
  const withV = (id, variants) => [`fav/${id}`, JSON.stringify({ id, name: 'Coffee', kcal: 1, variants }), 0, 1], one = { id: 'v', name: 'black', kcal: 2, protein: 0 };
  r = (await a.sync({ ops: [withV('many', Array.from({ length: 100 }, (_, i) => ({ id: 'v' + i, name: 'Taste number ' + i + ' ' + 'x'.repeat(60), kcal: i, protein: 1 })))] })).json;
  t.eq([r.rejected.length, JSON.parse(r.mine[0][1]).variants.length], [0, 100], 'a favourite can have 100 variants');
  for (const [i, v] of [Array(101).fill(one), 'x', [null], [{ ...one, id: '<b>' }], [{ ...one, name: undefined }], [{ ...one, kcal: -1 }], [{ ...one, protein: 'x' }], [{ ...one, fat: -1 }], [{ ...one, carbs: '5' }], [{ ...one, code: '<b>' }]].entries())
    { r = (await a.sync({ ops: [withV('bad' + i, v)] })).json; t.eq(r.rejected.length, 1, `refused variants: ${JSON.stringify(v).slice(0, 50)}`); }
  t.eq((await a.sync({ ops: 'x' })).status, 400, 'nonsense gets 400');
  t.eq((await a.req('POST', '/api/sync', '{oops')).status, 400, 'broken JSON gets 400');
  t.eq((await a.req('POST', '/api/sync', JSON.stringify({ x: 'y'.repeat(600000) }))).status, 413, 'a huge request gets 413');
  r = (await a.sync({ ops: [["weighIn/2026-03-03' OR '1'='1", '80', 0, 1]] })).json;
  t.eq(r.rejected.length, 1, 'SQL in a key is just a bad key');

  console.log('amount of data');
  const days = i => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
  const many = Array.from({ length: 6000 }, (_, i) => op(`entry/${days(i % 1500)}/big${i}`, meal('big' + i, 'Meal number ' + i, 500), 0, 1));
  const t0 = Date.now();
  for (let i = 0; i < many.length; i += 1000) await Promise.all([0, 200, 400, 600, 800].map(j => a.sync({ ops: many.slice(i + j, i + j + 200) })));
  const t1 = Date.now();
  let cursor = 0, got = new Map(), pages = 0;
  for (let more = true; more; pages++) { r = (await a.sync({ cursor })).json; r.news.forEach(x => got.set(x[0], x[1])); cursor = r.cursor; more = r.more; }
  t.eq([...got.keys()].filter(k => /\/big/.test(k)).length, 6000, `4 years of meals (6000) stored and read back completely (${t1 - t0} ms, ${Date.now() - t1} ms in ${pages} pages)`);

  console.log('another database');
  t.ok((await a.sync({ epoch: 'other', cursor: 5 })).json.reset, 'a device that knows another database is told to send everything');
  t.ok((await a.sync({ cursor: 1e9 })).json.reset, 'a device that is ahead of a restored database too');

  console.log('logout and expiry');
  const e = from(); await e.login(USER, PASS); const stolen = e.cookie;
  const out = await e.req('POST', '/api/logout', '{}');
  t.ok(out.status === 200 && /Max-Age=0/.test(out.set), 'logout clears the cookie');
  e.cookie = stolen;
  t.eq((await e.sync({})).status, 401, 'the old cookie is worthless after logout');
  t.eq((await d.sync({})).status, 200, 'other devices stay logged in');
  await a.req('POST', '/api/logout', '{"everywhere":true}');
  t.eq((await d.sync({})).status, 401, '"Log out on all devices" ends the other sessions too');
  await d.login(USER, PASS);
  await s.sql(`UPDATE sessions SET expires_at = ${Date.now() - 1}`);
  t.eq((await d.sync({})).status, 401, 'an expired session is refused by the server');
  await d.login(USER, PASS);

  console.log('changing or missing secrets');
  const next = throwaway();
  await s.down(); await s.up(next);
  t.eq((await d.sync({})).status, 401, 'changing the password logs every device out');
  t.eq([(await d.login(USER, PASS)).status, (await d.login(next.LEDGER_USERNAME, next.LEDGER_PASSWORD)).status], [401, 303], 'old password refused, new one works');
  t.ok((await d.sync({})).json.news.length > 0, 'the data is still there');
  for (const [vars, what] of [[{}, 'no secrets'], [{ LEDGER_USERNAME: 'someone', LEDGER_PASSWORD: 'x7' }, 'a 2-character password']]) {
    await s.down(); await s.up(vars);
    const f = from(), p = await f.get('/');
    t.ok(p.status === 503 && /Almost ready/.test(p.text), `${what}: "Almost ready" page`, p.status);
    t.eq([(await f.login('', '')).status, (await f.login('someone', 'x7')).status, (await d.sync({})).status, (await f.get('/sync.js')).status], [503, 503, 503, 503], `${what}: nobody gets in`);
  }
  await s.down(); await s.up({ LEDGER_USERNAME: 'someone', LEDGER_PASSWORD: 'x7q' });
  const g = from();
  t.eq([(await g.login('someone', 'x7')).status, (await g.login('someone', 'x7q')).status, (await g.sync({})).status], [401, 303, 200], 'a 3-character password works');
} catch (e) { t.ok(false, 'crashed: ' + e.stack); console.log(s.log().slice(-3000)); }
await s.stop();
t.end();
