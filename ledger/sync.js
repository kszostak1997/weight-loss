/* =========================================================
   CLOUD — keeps the app's data the same on every device.

   The app still works on one plain object (`db` in index.html) and calls
   save(). This file splits that object into small records, notices which ones
   changed, stores them on the device at once, and sends them to the server as
   soon as there is a connection. Offline, changes simply wait.

   On the device (localStorage):
     ledger-cloud          working copy + changes waiting to be sent
     ledger-v2, ledger-v1  data from before the login existed. Only ever read
                           here; removed only when the user asks for it.
     ledger-old-data       remembers that the old data was already uploaded
   ========================================================= */
const Cloud = (() => {
  const KEY = 'ledger-cloud', OLD_KEYS = ['ledger-v2', 'ledger-v1'], OLD_STATUS = 'ledger-old-data';
  const SHELL = 'ledger-shell-2', SHELL_FILES = ['./', './sync.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
  const MAX_OPS = 200, MAX_CHARS = 200000, MACROS = ['protein', 'fat', 'carbs'];

  /* ---------- the app's object <-> records ---------- */
  const empty = () => ({ profile:null, favs:[], entries:{}, seen:{}, weighIns:{}, activity:{}, customEx:{}, exFavs:[], settings:{ stepGoal:8000 } });

  /* same content, same text: keys sorted, unset fields dropped */
  const canon = v => JSON.stringify(v, (k, x) => {
    if(!x || typeof x !== 'object' || Array.isArray(x)) return x;
    return Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]]));
  });

  const without = (o, f) => { const c = Object.assign({}, o); delete c[f]; return c; };

  const variantUse = (f, v) => (f.id + '_' + v.id).slice(0, 64);

  function explode(db){
    const out = {}, put = (k, v) => { out[k] = canon(v); };
    Object.entries(db.profile || {}).forEach(([f, v]) => { if(v != null) put('profile/' + f, v); });
    Object.entries(db.settings || {}).forEach(([f, v]) => { if(v != null) put('settings/' + f, v); });
    Object.entries(db.weighIns || {}).forEach(([d, kg]) => { if(kg != null) put('weighIn/' + d, kg); });
    Object.entries(db.activity || {}).forEach(([d, rec]) => {
      if(rec.steps > 0) put('steps/' + d, rec.steps);
      Object.entries(rec.ex || {}).forEach(([id, on]) => { if(on) put('ex/' + d + '/' + id, 1); });
    });
    ['entries', 'customEx'].forEach(field => {
      const kind = field === 'entries' ? 'entry/' : 'customEx/';
      Object.entries(db[field] || {}).forEach(([d, list]) => (list || []).forEach(m => put(kind + d + '/' + m.id, m)));
    });
    [['favs', 'fav'], ['exFavs', 'exFav']].forEach(([field, kind]) => (db[field] || []).forEach(f => {
      const c = without(f, 'uses');
      if(c.variants) c.variants = c.variants.map(v => without(v, 'uses'));
      if(c.categories) c.categories = [...c.categories].sort();
      put(kind + '/' + f.id, c);
      /* counted apart, so using a favourite never clashes with editing it */
      if(f.uses) put(kind + 'Use/' + f.id, f.uses);
      (f.variants || []).forEach(v => { if(v.uses) put(kind + 'Use/' + variantUse(f, v), v.uses); });
    }));
    Object.entries(db.seen || {}).forEach(([k, on]) => { if(on) put('seen/' + k, 1); });
    return out;
  }

  function implode(recs){
    const db = empty(), profile = {};
    Object.keys(recs).sort().forEach(k => {
      const v = JSON.parse(recs[k][0]), p = k.split('/'), kind = p[0], a = p[1], b = p[2];
      if(kind === 'profile') profile[a] = v;
      else if(kind === 'settings') db.settings[a] = v;
      else if(kind === 'weighIn') db.weighIns[a] = v;
      else if(kind === 'steps') (db.activity[a] = db.activity[a] || { ex:{} }).steps = v;
      else if(kind === 'ex') (db.activity[a] = db.activity[a] || { ex:{} }).ex[b] = true;
      else if(kind === 'entry') (db.entries[a] = db.entries[a] || []).push(v);
      else if(kind === 'customEx') (db.customEx[a] = db.customEx[a] || []).push(v);
      else if(kind === 'fav' || kind === 'exFav'){
        const use = recs[kind + 'Use/' + a];
        v.uses = use ? JSON.parse(use[0]) : 0;
        (v.variants || []).forEach(x => { const n = recs[kind + 'Use/' + variantUse(v, x)]; x.uses = n ? JSON.parse(n[0]) : 0; });
        if(kind === 'fav' && !v.categories) v.categories = ['main'];
        db[kind + 's'].push(v);
      }
      else if(kind === 'seen') db.seen[k.slice(5)] = 1;
    });
    /* `at` = the moment an item was added: the order that every device agrees on */
    const byTime = (x, y) => (x.at || 0) - (y.at || 0) || (x.id < y.id ? -1 : 1);
    Object.values(db.entries).forEach(l => l.sort(byTime));
    Object.values(db.customEx).forEach(l => l.sort(byTime));
    if(['sex', 'age', 'h', 'w', 'tw'].every(f => profile[f] != null)) db.profile = profile;
    return db;
  }

  /* ---------- the copy on this device ---------- */
  const fresh = () => ({ v:1, device:randomId(), complete:false, epoch:'', cursor:0, recs:{}, pend:{}, conflicts:[], resolve:[], bad:{}, last:0 });
  const randomId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
  function load(){
    try{ const s = JSON.parse(localStorage.getItem(KEY)); if(s && s.v === 1) return s; }catch(e){}
    return null;
  }
  /* Every change reads, edits and writes the stored copy in one go, so two open
     tabs add to each other's work instead of overwriting it. */
  function edit(fn){
    const st = load() || fresh();
    const r = fn(st);
    try{ localStorage.setItem(KEY, JSON.stringify(st)); full = false; }
    catch(e){ if(!full) hooks.toast('Not saved: this device has no storage space left'); full = true; }
    return r;
  }

  let hooks = null, full = false;
  let view = {};          // what the screen shows: key -> [value, revision]
  let state = 'start';    // start | ok | offline | loggedout | error
  let shellStored = false, stale = false, running = null, again = false, timer = null, leaving = false;

  const look = (st, db) => {
    const now = explode(db);
    view = {};
    Object.keys(now).forEach(k => { view[k] = [now[k], (st.recs[k] || [0, 0])[1]]; });
  };

  /* what changed on screen since the last look, stored and queued for sending */
  function commit(db){
    const now = explode(db), t = Date.now(), changes = [];
    Object.keys(now).forEach(k => { if(!view[k] || view[k][0] !== now[k]) changes.push([k, now[k]]); });
    Object.keys(view).forEach(k => { if(!(k in now)) changes.push([k, null]); });
    if(!changes.length) return;
    edit(st => changes.forEach(([k, v]) => {
      /* base = the revision the user was looking at, not the newest one we may
         have received since; that is how the server notices a clash */
      const base = st.pend[k] ? st.pend[k][1] : (view[k] ? view[k][1] : 0);
      st.pend[k] = [v, base, t];
      delete st.bad[k];
      if(v === null){ delete st.recs[k]; delete view[k]; }
      else { st.recs[k] = [v, base]; view[k] = [v, base]; }
    }));
    schedule(1200);
    hooks.status();
  }

  /* show what other devices (or tabs) changed, unless the user is typing */
  function refresh(){
    const st = load();
    if(!hooks) return;
    if(!st || !st.complete) return hooks.status();   // never show half of the data
    const db = implode(st.recs), next = Object.entries(explode(db));
    const same = next.length === Object.keys(view).length && next.every(([k, v]) => view[k] && view[k][0] === v);
    if(same){ look(st, db); stale = false; }        // only the revisions moved on
    else if(hooks.busy()) stale = true;
    else { stale = false; look(st, db); hooks.show(db); }
    hooks.status();
  }
  const catchUp = () => { if(stale) refresh(); };

  /* ---------- talking to the server ---------- */
  class LoggedOut extends Error {}
  async function post(path, body, keepalive){
    const r = await fetch(path, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body), cache:'no-store', keepalive:!!keepalive,
      signal:AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined });
    if(r.status === 401) throw new LoggedOut();
    if(!r.ok) throw Object.assign(new Error('server said ' + r.status), { status:r.status });
    return r.json();
  }

  function takeSome(entries){
    const ops = []; let chars = 0;
    for(const [k, [v, base, t]] of entries){
      chars += k.length + (v || '').length + 40;
      if(ops.length && (ops.length >= MAX_OPS || chars > MAX_CHARS)) break;
      ops.push([k, v, base, t]);
    }
    return ops;
  }

  function apply(sent, r){
    edit(st => {
      if(r.reset){
        /* another database than before: send it everything this device has.
           Time 0 = "older than anything", so whatever is there already is kept. */
        st.epoch = r.epoch; st.cursor = 0;
        Object.keys(st.recs).forEach(k => { const p = st.pend[k]; st.pend[k] = [st.recs[k][0], 0, p ? p[2] : 0]; });
        return;
      }
      st.epoch = r.epoch; st.cursor = r.cursor; st.conflicts = r.conflicts; st.last = Date.now();
      st.resolve = st.resolve.filter(id => !sent.resolve.includes(id));
      const rows = new Map(r.news.map(row => [row[0], row]));
      const refused = new Map(r.rejected);
      sent.ops.forEach(([k]) => { if(!refused.has(k)) rows.set(k, r.mine.find(row => row[0] === k) || [k, null, 0]); });
      const ops = new Map(sent.ops.map(op => [op[0], op]));
      refused.forEach((why, k) => { if(st.pend[k] && st.pend[k][2] === ops.get(k)[3]){ delete st.pend[k]; st.bad[k] = why; } });
      rows.forEach(([k, v, rev]) => {
        const p = st.pend[k], op = ops.get(k);
        if(p && !(op && p[0] === op[1] && p[2] === op[3])){
          /* changed here again in the meantime: keep that, it is sent next */
          if(op && op[1] === v){ p[1] = rev; if(st.recs[k]) st.recs[k][1] = rev; }
          return;
        }
        delete st.pend[k];
        if(st.bad[k]) return;
        if(v === null) delete st.recs[k]; else st.recs[k] = [v, rev];
      });
    });
  }

  async function exchange(){
    for(let more = true; more;){
      const st = load() || edit(s => s);
      const sent = { epoch:st.epoch, cursor:st.cursor, device:st.device, ops:takeSome(Object.entries(st.pend)), resolve:st.resolve.slice(0, 200) };
      const r = await post('api/sync', sent);
      if(leaving || !load()) throw new Error('logged out meanwhile');   // do not write a half-filled copy back
      apply(sent, r);
      more = r.reset || r.more || Object.keys(load().pend).length > 0;
    }
    edit(st => { st.complete = true; });
  }

  const oneAtATime = fn => navigator.locks ? navigator.locks.request('ledger-sync', fn) : fn();

  /* Sends and receives until both sides match. Resolves to true on success. */
  function sync(){
    clearTimeout(timer);
    if(running){ again = true; return running; }
    running = (async () => {
      try{
        do{ again = false; await oneAtATime(exchange); }while(again && !leaving);
        state = 'ok';
        if(!shellStored && !leaving){ shellStored = true; storeShell(); }
      }catch(e){
        state = e instanceof LoggedOut ? 'loggedout' : e.status ? 'error' : 'offline';
        console.warn('sync:', e.message);
      }
      running = null;
      if(!leaving) refresh();
      return state === 'ok';
    })();
    return running;
  }
  function schedule(ms){ clearTimeout(timer); timer = setTimeout(sync, ms); }

  /* The app itself is behind the login, so it is stored for offline use after
     the first successful sync instead of when the service worker installs. */
  async function storeShell(){
    try{
      const c = await caches.open(SHELL);
      await Promise.all(SHELL_FILES.map(async f => { const r = await fetch(f, { cache:'no-cache' }); if(r.ok && !r.redirected) await c.put(f, r); }));
    }catch(e){}
  }

  /* ---------- bringing in older data ---------- */
  const ID = /^[A-Za-z0-9_-]{1,64}$/, DAY = /^\d{4}-\d{2}-\d{2}$/;
  function hash(s){ let h = 5381; for(let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }

  /* Turns any backup or older version of the data into today's shape. Returns
     what it had to leave out, so that can be shown instead of hidden. */
  function tidy(raw){
    if(!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a backup');
    if(!['profile','entries','favs','weighIns'].some(f => raw[f] && typeof raw[f] === 'object')) throw new Error('not a backup');
    const db = empty(), skipped = [], number = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
    const item = (x, where, i) => {
      if(!x || typeof x !== 'object' || !String(x.name || '').trim()){ skipped.push(where); return null; }
      const c = Object.assign({}, x, { name:String(x.name).slice(0, 500), kcal:Math.max(0, number(x.kcal)) });
      if(!ID.test(String(c.id))) c.id = 'x' + hash(where + i + canon(x)); else c.id = String(c.id);
      MACROS.forEach(f => { if(f in c) c[f] = Math.max(0, number(c[f])); });
      if('t' in c && !/^\d{1,2}:\d{2}$/.test(c.t)) delete c.t;
      if('at' in c && !Number.isFinite(c.at)) delete c.at;
      if('code' in c && !/^\d{8,14}$/.test(c.code)) delete c.code;
      return c;
    };
    /* older items have no `at` yet: take it from their date, time and place in the list */
    const ordered = (d, list) => list.map((x, i) => {
      if(x.at != null) return x;
      const [y, m, day] = d.split('-').map(Number), [h, min] = (x.t || '0:0').split(':').map(Number);
      return Object.assign(x, { at:Date.UTC(y, m - 1, day, h, min) + i });
    });
    const days = (field, each) => Object.entries(raw[field] || {}).forEach(([d, v]) => DAY.test(d) ? each(d, v) : skipped.push(field + ' ' + d));

    if(raw.profile) db.profile = Object.fromEntries(Object.entries(raw.profile).filter(([, v]) => v != null && typeof v !== 'object'));
    Object.assign(db.settings, raw.settings || {});
    days('entries',  (d, l) => { db.entries[d]  = ordered(d, (l || []).map((x, i) => item(x, 'food on ' + d, i)).filter(Boolean)); });
    days('customEx', (d, l) => { db.customEx[d] = ordered(d, (l || []).map((x, i) => item(x, 'exercise on ' + d, i)).filter(Boolean)); });
    days('weighIns', (d, kg) => { if(kg == null) return; if(number(kg) >= 1 && number(kg) <= 1000) db.weighIns[d] = number(kg); else skipped.push('weight on ' + d); });
    days('activity', (d, r) => {
      const ex = {};
      Object.entries((r && r.ex) || {}).forEach(([id, on]) => { if(on && ID.test(id)) ex[id] = true; });
      db.activity[d] = { ex, steps:Math.max(0, Math.round(number(r && r.steps))) };
    });
    db.favs = (raw.favs || []).map((x, i) => item(x, 'a favourite', i)).filter(Boolean).map(f => {
      if(!Array.isArray(f.categories)) f.categories = f.category ? [f.category] : ['main'];
      f.note = String(f.note || '').slice(0, 1000);
      if(f.variants){
        const ids = new Set();
        f.variants = (Array.isArray(f.variants) ? f.variants : []).slice(0, 100).map((x, i) => item(x, 'a variant of ' + f.name, i))
          .filter(v => v && !ids.has(v.id) && ids.add(v.id)).map(v => Object.assign(v, { name:v.name.slice(0, 100) }));
        if(!f.variants.length) delete f.variants;
      }
      return without(f, 'category');
    });
    db.exFavs = (raw.exFavs || []).map((x, i) => item(x, 'a favourite exercise', i)).filter(Boolean);
    Object.keys(raw.seen || {}).forEach(k => { if(/^[\x20-\x7e]{1,80}$/.test(k)) db.seen[k] = 1; });
    return { db, skipped };
  }

  function count(db){
    const lists = o => Object.values(o).filter(l => l.length);
    return {
      profile:db.profile ? 1 : 0,
      days:lists(db.entries).length, meals:lists(db.entries).reduce((a, l) => a + l.length, 0),
      weighIns:Object.keys(db.weighIns).length,
      activity:Object.values(db.activity).filter(r => r.steps > 0 || Object.keys(r.ex).length).length,
      exercises:lists(db.customEx).reduce((a, l) => a + l.length, 0),
      favs:db.favs.length, exFavs:db.exFavs.length,
    };
  }

  /* Adds older data to the cloud without replacing anything there. Where both
     have a value for the same thing, the cloud keeps its own and the other one
     goes to the "Needs a look" list. Safe to repeat. */
  async function bringIn(raw){
    const { db, skipped } = tidy(raw);
    if(!(await sync())) return { ok:false };
    const st = load(), cloud = implode(st.recs);

    /* the same favourite can have another id on another device */
    const numbers = x => [x.kcal, ...MACROS.map(k => x[k] || 0)];
    const alike = f => canon([f.name.trim().toLowerCase(), numbers(f), f.note || '', [...(f.categories || [])].sort(), !!f.byCount, f.byCount ? f.unit : '',
      (f.variants || []).map(v => [v.name.trim().toLowerCase(), numbers(v)])]);
    const uses = [];
    ['favs', 'exFavs'].forEach(field => {
      const have = new Map(cloud[field].map(f => [alike(f), f]));
      db[field] = db[field].filter(f => {
        const twin = have.get(alike(f));
        if(!twin || twin.id === f.id) return true;
        if((f.uses || 0) > (twin.uses || 0)) uses.push([field.slice(0, -1) + 'Use/' + twin.id, String(f.uses)]);
        return false;
      });
    });

    const recs = explode(db);
    if(recs['settings/stepGoal'] === '8000') delete recs['settings/stepGoal'];   // the default, not a choice
    /* the profile goes last: if the connection breaks, the app is not "set up" with half of the data */
    /* the same meal can have a slightly different `at` when an old list changed in between */
    const plain = (k, v) => /^(entry|customEx)\//.test(k) ? canon(without(JSON.parse(v), 'at')) : v;
    const todo = Object.entries(recs).filter(([k, v]) => !st.recs[k] || plain(k, st.recs[k][0]) !== plain(k, v))
      .sort(([a], [b]) => a.startsWith('profile/') - b.startsWith('profile/')).map(([k, v]) => [k, [v, 0, 0]]);
    /* its own device name: an import must never pass for a later edit made here */
    const device = randomId() + ':import';
    let added = 0, differ = 0;
    try{
      while(todo.length){
        const ops = takeSome(todo);
        const now = load();
        const r = await post('api/sync', { epoch:now.epoch, cursor:now.cursor, device, ops, resolve:[] });
        if(r.reset) return { ok:false };
        const ended = new Map(r.mine.map(row => [row[0], row[1]]));
        r.rejected.forEach(([k, why]) => skipped.push(label(k) + ' (' + why + ')'));
        const refused = new Set(r.rejected.map(x => x[0]));
        ops.forEach(([k, v]) => { if(refused.has(k)) return; if(ended.get(k) === v) added++; else if(!/^(favUse|exFavUse|seen)\//.test(k)) differ++; });
        todo.splice(0, ops.length);
      }
    }catch(e){
      state = e instanceof LoggedOut ? 'loggedout' : e.status ? 'error' : 'offline';
      hooks.status();
      return { ok:false, partly:added > 0 };
    }
    if(uses.length) edit(s => uses.forEach(([k, v]) => { s.pend[k] = [v, (s.recs[k] || [0, 0])[1], Date.now()]; s.recs[k] = [v, s.pend[k][1]]; }));
    await sync();
    return { ok:true, added, differ, skipped };
  }

  /* data saved in this browser before the login existed */
  function oldData(){
    for(const key of OLD_KEYS){
      const text = localStorage.getItem(key);
      if(!text) continue;
      try{
        const { db } = tidy(JSON.parse(text)), c = count(db);
        /* the twelve starter favourites alone are not worth asking about */
        if(!(c.profile || c.meals || c.weighIns || c.activity || c.exercises || c.exFavs || db.favs.some(f => f.uses))) continue;
        const sig = hash(text);
        return { key, text, counts:c, sig, status:localStorage.getItem(OLD_STATUS) === sig ? 'uploaded' : 'new' };
      }catch(e){ return { key, text, counts:null, status:'unreadable' }; }
    }
    return null;
  }
  const oldDataUploaded = old => { try{ localStorage.setItem(OLD_STATUS, old.sig); }catch(e){} };
  const deleteOldData = () => [...OLD_KEYS, OLD_STATUS].forEach(k => localStorage.removeItem(k));

  /* ---------- clashes ---------- */
  function label(k){
    const [kind, a] = k.split('/'), day = DAY.test(a) ? new Date(a + 'T12:00:00').toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' }) : '';
    const names = { age:'Age', h:'Height', sex:'Sex', w:'Starting weight', tw:'Target weight', pace:'Pace', proteinPerKg:'Protein per kg', stepGoal:'Step goal' };
    return { profile:names[a] || a, settings:names[a] || a, weighIn:'Weight on ' + day, steps:'Steps on ' + day, ex:'Exercise on ' + day,
             entry:'Food on ' + day, customEx:'Exercise on ' + day, fav:'Favourite', exFav:'Favourite exercise' }[kind] || k;
  }
  function describe(k, text){
    if(text == null) return 'nothing';
    const v = JSON.parse(text), f = k.split('/')[1];
    const macros = x => MACROS.filter(m => x[m]).map(m => ', ' + x[m] + ' g ' + m).join('');
    if(v && v.variants) return v.name + (v.note ? ' (' + v.note + ')' : '') + ': ' + v.variants.map(x => x.name + ' ' + x.kcal + ' kcal' + macros(x)).join('; ');
    if(v && typeof v === 'object') return v.name + ', ' + v.kcal + ' kcal' + (v.byCount ? ' per ' + (v.unit || 'rep') : '') + macros(v) + (v.note ? ', ' + v.note : '');
    if(k.startsWith('weighIn/') || (k.startsWith('profile/') && (f === 'w' || f === 'tw'))) return v + ' kg';
    if(k === 'profile/pace') return v + ' kg a week';
    if(k === 'profile/h') return v + ' cm';
    if(k === 'profile/sex') return v === 'm' ? 'Male' : 'Female';
    return String(v);
  }
  function conflicts(){
    const st = load();
    if(!st) return [];
    return st.conflicts.filter(([id]) => !st.resolve.includes(id))
      .map(([id, k, lost]) => ({ id, title:label(k), kept:describe(k, (st.recs[k] || [null])[0]), other:describe(k, lost) }));
  }
  function settle(id, useOther){
    edit(st => {
      const c = st.conflicts.find(x => x[0] === id);
      if(!c) return;
      if(useOther){
        const k = c[1], base = st.pend[k] ? st.pend[k][1] : (st.recs[k] || [0, 0])[1];
        st.pend[k] = [c[2], base, Date.now()];
        st.recs[k] = [c[2], base];
      }
      st.resolve.push(id);
    });
    refresh();
    schedule(0);
  }

  const settleAll = () => edit(st => { st.resolve = [...new Set([...st.resolve, ...st.conflicts.map(c => c[0])])]; });

  /* ---------- leaving ---------- */
  /* Logging out removes this device's copy, so everything has to be in the
     cloud first. Returns an error text, or null when done. */
  async function logout(everywhere){
    const ok = await sync(), st = load() || fresh(), waiting = Object.keys(st.pend).length + Object.keys(st.bad).length;
    if(!ok && state !== 'loggedout') return 'You need a connection to log out' + (waiting ? '. ' + waiting + ' changes are not in the cloud yet' : '');
    if(waiting) return waiting + ' changes are not in the cloud yet, and logging out would delete them. Export a backup first or try again later';
    leaving = true;
    try{
      await oneAtATime(async () => {
        if(ok) await post('api/logout', { everywhere:!!everywhere }).catch(e => { if(!(e instanceof LoggedOut)) throw e; });
        localStorage.removeItem(KEY);
      });
    }catch(e){ leaving = false; return 'Could not reach the server. Try again'; }
    try{ await caches.delete(SHELL); }catch(e){}
    location.replace('login');
    return null;
  }

  function status(){
    const st = load();
    return { state, waiting:st ? Object.keys(st.pend).length : 0, refused:st ? Object.keys(st.bad) : [], last:st ? st.last : 0 };
  }

  /* hooks: show(db), busy(), status(), toast(text) */
  async function start(h){
    hooks = h;
    const st = load();
    if(st && st.complete){ const db = implode(st.recs); look(st, db); hooks.show(db); }
    listen();
    return sync();
  }

  function listen(){
    window.addEventListener('online', () => sync());
    window.addEventListener('storage', e => { if(e.key === KEY){ if(e.newValue) refresh(); else location.replace('login'); } });
    document.addEventListener('visibilitychange', () => {
      if(document.visibilityState === 'visible') return sync();
      /* closing the app: send what is waiting; if it fails it stays queued */
      const s = load();
      if(s && !leaving && Object.keys(s.pend).length) post('api/sync', { epoch:s.epoch, cursor:s.cursor, device:s.device, ops:takeSome(Object.entries(s.pend)).slice(0, 100), resolve:[] }, true).catch(() => {});
    });
    document.addEventListener('focusout', () => setTimeout(catchUp, 50));
    setInterval(() => { if(document.visibilityState === 'visible' && state !== 'loggedout') sync(); }, 60000);
  }

  return { start, commit, sync, catchUp, status, conflicts, settle, settleAll, bringIn, oldData, oldDataUploaded, deleteOldData, logout, count, tidy, explode, implode, empty, label };
})();
