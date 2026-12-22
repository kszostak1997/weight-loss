/* POST /api/sync: the only data endpoint. index.js checks the session first.

   The browser sends its changes and the last revision it knows; it gets back
   everything that is new. One change ("op") is [key, value, base, time]:
     value  JSON text, or null for "deleted"
     base   the revision the device had seen when the user made the change
     time   when the user made the change (ms)

   When another device changed the same record in between ("clash"):
     value vs deleted   the value stays: an entry is never lost to a deletion
     value vs value     the later change wins, the other one is saved in
                        `conflicts` and shown to the user. Imported old data
                        is sent with time 0, so it never replaces anything.
   Different meals have different ids, so adding food on two devices at the
   same time is never a clash.                                               */
import { withSchema } from './schema.js';

export const MAX_OPS = 200;
export const MAX_BODY = 512 * 1024;
const PAGE = 500;

const DATE = '\\d{4}-\\d{2}-\\d{2}', ID = '[A-Za-z0-9_-]{1,64}';
const num = (min, max) => v => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const text = max => v => typeof v === 'string' && v.length <= max;
const optional = check => v => v === undefined || check(v);
const kcal = num(0, 1e6), time = optional(v => typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v));

const item = fields => (v, key) =>
  v !== null && typeof v === 'object' && !Array.isArray(v) &&
  v.id === key.slice(key.lastIndexOf('/') + 1) &&
  text(500)(v.name) && kcal(v.kcal) && Object.entries(fields).every(([f, check]) => check(v[f]));

const code = optional(v => typeof v === 'string' && /^\d{8,14}$/.test(v));      // barcode
const macros = { protein: optional(num(0, 1e5)), fat: optional(num(0, 1e5)), carbs: optional(num(0, 1e5)) };
/* a favourite in several versions, each with its own kcal and macros */
const variants = v => Array.isArray(v) && v.length <= 100 && v.every(x =>
  x !== null && typeof x === 'object' && typeof x.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x.id) &&
  text(100)(x.name) && kcal(x.kcal) && code(x.code) && Object.entries(macros).every(([f, check]) => check(x[f])));

const KINDS = [
  [`profile/[A-Za-z]{1,24}`,   v => num(-1e6, 1e6)(v) || text(40)(v)],
  [`settings/[A-Za-z]{1,24}`,  v => num(-1e6, 1e6)(v) || text(40)(v)],
  [`weighIn/${DATE}`,          num(1, 1000)],
  [`steps/${DATE}`,            num(1, 1e6)],
  [`ex/${DATE}/${ID}`,         v => v === 1],
  [`entry/${DATE}/${ID}`,      item({ ...macros, t: time, at: optional(num(0, 1e14)) })],
  [`customEx/${DATE}/${ID}`,   item({ at: optional(num(0, 1e14)) })],
  [`fav/${ID}`,                item({ ...macros, code, note: optional(text(1000)),
                                      categories: optional(v => Array.isArray(v) && v.length <= 20 && v.every(text(40))),
                                      variants: optional(variants) })],
  [`exFav/${ID}`,              item({ unit: optional(text(100)) })],
  [`(?:favUse|exFavUse)/${ID}`, num(0, 1e9)],
  [`seen/[\\x20-\\x7e]{1,80}`, v => v === 1],
].map(([pattern, check]) => [new RegExp(`^${pattern}$`), check]);

/* counters and "already shown" flags: a clash there is not worth asking about */
const QUIET = /^(favUse|exFavUse|seen)\//;

/* returns the reason an op cannot be stored, or null */
function opProblem([k, v, base, t]) {
  if (typeof k !== 'string') return 'bad key';
  const kind = KINDS.find(([re]) => re.test(k));
  if (!kind) return 'unknown kind of data';
  if (!Number.isInteger(base) || base < 0 || !Number.isFinite(t)) return 'bad revision or time';
  if (v === null) return null;
  if (typeof v !== 'string' || v.length > 30000) return 'too large';
  try { return kind[1](JSON.parse(v), k) ? null : 'unexpected value'; } catch { return 'not JSON'; }
}

const OPS = `(SELECT key AS i, json_extract(value, '$[0]') AS k, json_extract(value, '$[1]') AS v,
                     json_extract(value, '$[2]') AS b, MIN(json_extract(value, '$[3]'), ?2) AS t,
                     json_extract(value, '$[4]') AS quiet FROM json_each(?1))`;

export async function sync(env, body) {
  const { epoch = '', cursor = 0, device = '', ops = [], resolve = [] } = body || {};
  if (typeof epoch !== 'string' || !Number.isInteger(cursor) || cursor < 0 ||
      typeof device !== 'string' || !/^[A-Za-z0-9:_-]{1,40}$/.test(device) ||
      !Array.isArray(ops) || ops.length > MAX_OPS || !ops.every(o => Array.isArray(o) && o.length === 4) ||
      !Array.isArray(resolve) || resolve.length > 200 || !resolve.every(Number.isInteger)) {
    return { status: 400, body: { error: 'bad request' } };
  }

  const rejected = [], good = [], keys = new Set();
  for (const op of ops) {
    const problem = keys.has(op[0]) ? 'sent twice' : opProblem(op);
    if (problem) { rejected.push([String(op[0]).slice(0, 200), problem]); continue; }
    keys.add(op[0]);
    good.push([op[0], op[1], op[2], Math.floor(op[3]), QUIET.test(op[0]) ? 1 : 0]);
  }

  return withSchema(env.DB, async () => {
    const q = (sql, ...args) => env.DB.prepare(sql).bind(...args);

    /* A different database (or one restored from a backup) than the device
       last talked to: tell it to send everything again. */
    const meta = await q('SELECT seq, epoch FROM meta WHERE id = 1').first();
    if ((epoch && epoch !== meta.epoch) || cursor > meta.seq) {
      return { status: 200, body: { reset: true, epoch: meta.epoch } };
    }

    const batch = [], json = JSON.stringify(good), now = Date.now();
    if (resolve.length) batch.push(q('DELETE FROM conflicts WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(resolve)));
    if (good.length) batch.push(
      /* a batch is one transaction, so nobody else writes between these */
      q('UPDATE meta SET seq = seq + ? WHERE id = 1', good.length),
      q(`INSERT INTO conflicts (k, lost, lost_t, at)
         SELECT r.k, CASE WHEN o.t > r.t THEN r.v ELSE o.v END, MIN(o.t, r.t), ?2
           FROM ${OPS} o JOIN records r ON r.k = o.k
          WHERE r.rev <> o.b AND r.dev <> ?3 AND o.quiet = 0
            AND r.v IS NOT NULL AND o.v IS NOT NULL AND r.v <> o.v
         ON CONFLICT (k, lost) DO UPDATE SET lost_t = excluded.lost_t, at = excluded.at`, json, now, device),
      q(`INSERT INTO records (k, v, t, rev, dev)
         SELECT o.k, o.v, o.t, (SELECT seq FROM meta WHERE id = 1) - ?4 + o.i + 1, ?3
           FROM ${OPS} o LEFT JOIN records r ON r.k = o.k
          WHERE CASE WHEN r.k IS NULL THEN o.v IS NOT NULL
                     WHEN r.v IS o.v THEN 0
                     WHEN r.rev = o.b OR r.dev = ?3 THEN 1
                     WHEN r.v IS NULL THEN 1
                     WHEN o.v IS NULL THEN 0
                     ELSE o.t > r.t END
         ON CONFLICT (k) DO UPDATE SET v = excluded.v, t = excluded.t, rev = excluded.rev, dev = excluded.dev`,
        json, now, device, good.length));

    const at = batch.length;
    batch.push(
      q('SELECT k, v, rev FROM records WHERE k IN (SELECT value FROM json_each(?))', JSON.stringify([...keys])),
      q(`SELECT k, v, rev FROM records WHERE rev > ?1 AND (?1 > 0 OR v IS NOT NULL) ORDER BY rev LIMIT ${PAGE + 1}`, cursor),
      q('SELECT id, k, lost, lost_t FROM conflicts ORDER BY id DESC LIMIT 100'),
      q('SELECT seq FROM meta WHERE id = 1'));
    const results = await env.DB.batch(batch);
    const [mine, news, conflicts, seq] = results.slice(at).map(r => r.results);

    const more = news.length > PAGE;
    if (more) news.pop();
    const row = r => [r.k, r.v, r.rev];
    return { status: 200, body: {
      epoch: meta.epoch,
      cursor: more ? news[news.length - 1].rev : seq[0].seq,
      more,
      mine: mine.map(row),            // where the changes just sent ended up
      news: news.map(row),            // everything after the cursor
      conflicts: conflicts.map(c => [c.id, c.k, c.lost, c.lost_t]),
      rejected,
    } };
  });
}
