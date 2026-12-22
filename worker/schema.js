/* The database tables. They are created on first use (see withSchema), so
   nobody has to run a command or paste SQL to set the app up.

   records    one row per small piece of data ("entry/2026-09-06/ab12cd3",
              "profile/age", ...). v is JSON text, or NULL once deleted.
              rev goes up by one for every change, so a device can ask for
              "everything after rev N".
   conflicts  the losing value when two devices changed the same record.
              Kept until the user decides, so nothing disappears silently.
   sessions   logged-in devices. Only a keyed hash of the cookie is stored.
   attempts   recent login attempts, for the rate limit. Only a keyed hash
              of the address is stored.                                     */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS meta (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL, epoch TEXT NOT NULL)`,
  `INSERT OR IGNORE INTO meta (id, seq, epoch) VALUES (1, 0, lower(hex(randomblob(8))))`,
  `CREATE TABLE IF NOT EXISTS records (k TEXT PRIMARY KEY, v TEXT, t INTEGER NOT NULL, rev INTEGER NOT NULL, dev TEXT NOT NULL) WITHOUT ROWID`,
  `CREATE UNIQUE INDEX IF NOT EXISTS records_rev ON records (rev)`,
  `CREATE TABLE IF NOT EXISTS conflicts (id INTEGER PRIMARY KEY, k TEXT NOT NULL, lost TEXT NOT NULL, lost_t INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE (k, lost))`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, ip TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS attempts_at ON attempts (at)`,
];

export async function withSchema(db, fn) {
  try {
    return await fn();
  } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await db.batch(TABLES.map(sql => db.prepare(sql)));
    return fn();
  }
}
