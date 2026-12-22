/* npm test: runs all test files at the same time. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
const files = ['api', 'sync', 'offline', 'olddata', 'variants', 'products', 'logging'];
const codes = await Promise.all(files.map((f, i) => new Promise(done => {
  let out = '';
  const c = spawn(process.execPath, [join(import.meta.dirname, f + '.mjs'), 8810 + i * 10]);
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
  c.on('exit', code => { console.log(`\n===== ${f} =====\n${out}`); done(code); });
})));
process.exitCode = codes.some(Boolean) ? 1 : 0;
