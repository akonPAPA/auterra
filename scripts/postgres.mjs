// Start an isolated PostgreSQL development cluster; the existing Windows service is never modified.
import { access, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { root, localConfig, run } from './local.mjs';
const bin = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const dir = path.join(root, 'data/postgres');
const control = path.join(bin, 'pg_ctl.exe');

/** Initialize SCRAM authentication once and start PostgreSQL on a loopback-only development port. */
async function start() {
  const c = await localConfig();
  await access(control);
  try { await access(path.join(dir, 'PG_VERSION')); }
  catch {
    const passwordFile = path.join(root, 'data/pg-password');
    await writeFile(passwordFile, c.password);
    try { await run(path.join(bin, 'initdb.exe'), ['-D', dir, '-U', 'auterra', '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C', `--pwfile=${passwordFile}`]); }
    finally { await unlink(passwordFile).catch(() => {}); }
  }
  try { await run(control, ['status', '-D', dir], { stdio: 'ignore' }); return; }
  catch { /* A stopped development cluster is expected on first run. */ }
  await run(control, ['start', '-D', dir, '-l', path.join(root, 'data/postgres.log'), '-o', '-p 55432 -h 127.0.0.1', '-w']);
}
if (process.argv[2] === 'stop') await run(control, ['stop', '-D', dir, '-m', 'fast', '-w']);
else await start();
