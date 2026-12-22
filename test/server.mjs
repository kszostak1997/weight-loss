/* Starts the real Worker locally (wrangler dev, a throwaway database in a
   temporary folder). The username and password are made up on every run. */
import { spawn, execFile } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, cpSync, symlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
const WRANGLER = join(ROOT, 'node_modules/wrangler/bin/wrangler.js');

export const throwaway = () => ({ LEDGER_USERNAME: 'test-' + randomBytes(3).toString('hex'), LEDGER_PASSWORD: randomBytes(15).toString('base64url') });

export async function startServer(port, vars = throwaway()) {
  /* a copy, so several servers can run at once and a test can change files */
  const dir = mkdtempSync(join(tmpdir(), 'ledger-test-'));
  for (const f of ['worker', 'ledger', 'wrangler.jsonc']) cpSync(join(ROOT, f), join(dir, f), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  const secrets = v => writeFileSync(join(dir, '.dev.vars'), Object.entries(v).map(([k, x]) => `${k}=${JSON.stringify(x)}\n`).join(''));
  const url = `http://localhost:${port}`;
  let child, log = '';

  async function up(v) {
    secrets(v);
    child = spawn(process.execPath, [WRANGLER, 'dev', '--port', port, '--inspector-port', port + 1000, '--persist-to', join(dir, 'state'), '--show-interactive-dev-session=false'],
      { cwd: dir, env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 150; i++) {
      try { if ((await fetch(url + '/manifest.webmanifest')).ok) return; } catch {}
      if (child.exitCode !== null) break;
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error('the local server did not start:\n' + log);
  }
  const down = () => new Promise(done => {
    const old = child;
    if (!old || old.exitCode !== null || old.signalCode !== null) return done();
    const kill = setTimeout(() => old.kill('SIGKILL'), 4000);
    old.once('exit', () => { clearTimeout(kill); done(); });
    old.kill('SIGTERM');
  });

  await up(vars);
  return {
    url, vars, dir, log: () => log,
    down, up,
    /* runs SQL on the local database, to look inside or to move time forward */
    sql: command => new Promise((ok, fail) => execFile(process.execPath,
      [WRANGLER, 'd1', 'execute', 'ledger', '--local', '--persist-to', join(dir, 'state'), '--json', '--command', command],
      { cwd: dir, env: ENV, maxBuffer: 1e8 }, (e, out, err) => e ? fail(new Error(out + err)) : ok(JSON.parse(out)[0].results))),
    async stop() { await down(); rmSync(dir, { recursive: true, force: true }); },
  };
}

/* a small HTTP client that keeps its own cookie, like one browser */
export function client(url, ip) {
  let cookie = '';
  const c = {
    get cookie() { return cookie; }, set cookie(v) { cookie = v; },
    async req(method, path, body, headers = {}) {
      const h = { Origin: url, ...(ip ? { 'CF-Connecting-IP': ip } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers };
      for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
      const r = await fetch(url + path, { method, body, headers: h, redirect: 'manual' });
      const set = r.headers.get('set-cookie');
      if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0];
      const text = await r.text();
      let json = null; try { json = JSON.parse(text); } catch {}
      return { status: r.status, headers: r.headers, text, json, set };
    },
    get: (path, headers) => c.req('GET', path, undefined, headers),
    login: (user, pass) => c.req('POST', '/login', new URLSearchParams({ username: user, password: pass })),
    sync: body => c.req('POST', '/api/sync', JSON.stringify({ device: 'dev-a', ...body }), { 'Content-Type': 'application/json' }),
  };
  return c;
}

/* tiny test runner: prints every check, returns the number of failures */
export function suite(name) {
  let passed = 0; const failed = [];
  return {
    ok(cond, what, extra) {
      if (cond) { passed++; console.log(`  ok    ${what}`); }
      else { failed.push(what); console.log(`  FAIL  ${what}${extra === undefined ? '' : '\n        got: ' + JSON.stringify(extra).slice(0, 600)}`); }
      return cond;
    },
    eq(got, want, what) { return this.ok(JSON.stringify(got) === JSON.stringify(want), what, got); },
    end() { console.log(`${name}: ${passed} passed, ${failed.length} failed`); process.exitCode = failed.length ? 1 : 0; },
  };
}
