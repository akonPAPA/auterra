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
let stopping = false;
/** Stop both supervised services once when interrupted, or when either service exits unexpectedly. */
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null) child.kill();
}
/** Preserve failure status and stop the sibling service rather than leaving a partial development stack. */
function childExit(code) {
  if (!stopping) { process.exitCode = code || 1; stop(); }
}
/** Report process launch failures and shut down any service that did start. */
function childError(error) { console.error(error.message); process.exitCode = 1; stop(); }
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const child of children) { child.on('error', childError); child.on('exit', childExit); }
