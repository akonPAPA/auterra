// Prepare the isolated database, run Medusa migrations and seed explicitly marked development products.
import path from 'node:path';
import pg from 'pg';
import { root, localConfig, run, writeEnvironments } from './local.mjs';

/** Create the commerce database if absent, then apply framework and application migrations. */
async function setup() {
  await writeEnvironments();
  await run(process.execPath, ['scripts/postgres.mjs', 'start']);
  const c = await localConfig();
  const client = new pg.Client({ host: '127.0.0.1', port: 55432, user: 'auterra', password: c.password, database: 'postgres' });
  await client.connect();
  try {
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = 'auterra_commerce'");
    if (!found.rowCount) await client.query('CREATE DATABASE auterra_commerce');
  } finally { await client.end(); }
  const cli = path.join(root, 'node_modules/@medusajs/cli/cli.js');
  await run(process.execPath, [cli, 'db:migrate'], { cwd: path.join(root, 'apps/commerce') });
  await run(process.execPath, [cli, 'exec', './src/scripts/seed.ts'], { cwd: path.join(root, 'apps/commerce') });
  await writeEnvironments();
}
await setup();
