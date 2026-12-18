// Supervise the Medusa and Next.js processes as one local development session.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { root, run, writeEnvironments } from './local.mjs';
await writeEnvironments();
await run(process.execPath, ['scripts/postgres.mjs', 'start']);
const children = [
  spawn(process.execPath, [path.join(root, 'node_modules/@medusajs/cli/cli.js'), 'develop', '--host', '127.0.0.1'], { cwd: path.join(root, 'apps/commerce'), stdio: 'inherit', windowsHide: true }),
  spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', '3000'], { cwd: path.join(root, 'apps/storefront'), stdio: 'inherit', windowsHide: true })
];
/** Stop both supervised services when this session is interrupted or a child fails. */
function stop() { for (const child of children) child.kill(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) { child.on('error', error => { console.error(error.message); stop(); }); }
