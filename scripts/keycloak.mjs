// Local Keycloak lifecycle: render secrets into ignored data files, then drive Docker Compose.
// Docker is optional for development: when it is absent the script reports a clear status instead of failing the whole stack.
import { readFile, writeFile, access, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { root, keycloakSecrets } from './local.mjs';

const infraDir = path.join(root, 'infra/keycloak');
const composeFile = path.join(infraDir, 'compose.yml');
const realmTemplate = path.join(infraDir, 'auterra-realm.json');
const envFile = path.join(root, 'data/keycloak.env');
const realmFile = path.join(root, 'data/keycloak-realm.json');
const ISSUER = 'http://127.0.0.1:8080/realms/auterra';

/** Run Docker Compose with the rendered env file and stream its output. */
function compose(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', '--env-file', envFile, '-f', composeFile, ...args], { cwd: infraDir, stdio: 'inherit', windowsHide: true, shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`docker compose exited ${code}`))));
  });
}

/** Detect an installed Docker CLI without treating a stopped daemon as a missing tool. */
async function dockerAvailable() {
  return new Promise((resolve) => {
    const child = spawn('docker', ['--version'], { stdio: 'ignore', windowsHide: true, shell: process.platform === 'win32' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

/** Create local-only credentials once and keep them out of git and terminal output. */
async function credentials() {
  return keycloakSecrets();
}

/** Render the Compose env file and the realm import with the current local secrets. */
async function render() {
  await mkdir(path.join(root, 'data'), { recursive: true });
  const c = await credentials();
  await writeFile(envFile, [
    `KEYCLOAK_DB_PASSWORD=${c.keycloakDbPassword}`,
    `KEYCLOAK_ADMIN=${c.keycloakAdmin}`,
    `KEYCLOAK_ADMIN_PASSWORD=${c.keycloakAdminPassword}`,
    '',
  ].join('\n'));
  const template = await readFile(realmTemplate, 'utf8');
  const rendered = template.replace('__BACKEND_CLIENT_SECRET__', c.keycloakBackendSecret);
  if (rendered.includes('__BACKEND_CLIENT_SECRET__')) throw new Error('Realm template placeholder was not replaced');
  await writeFile(realmFile, rendered);
  return c;
}

/** Poll the realm discovery document until Keycloak finishes its first import. */
async function waitForRealm(timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(4000) });
      if (response.ok) {
        const document = await response.json();
        if (document.issuer === ISSUER) return document;
      }
    } catch { /* Keycloak is still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(`Keycloak realm did not become ready within ${timeoutMs} ms`);
}

async function start() {
  await render();
  if (!(await dockerAvailable())) {
    console.error('Docker is not available. Install Docker Desktop, then run: npm run auth:start');
    process.exitCode = 1;
    return;
  }
  await compose(['up', '-d']);
  const document = await waitForRealm();
  console.log(`Keycloak realm ready: ${document.issuer}`);
  console.log('Credentials remain in data/local-config.json and data/keycloak.env (both ignored by git).');
}

async function stop() {
  if (!(await dockerAvailable())) { console.error('Docker is not available; nothing to stop.'); return; }
  await compose(['down']);
  console.log('Keycloak stopped. Data volume is preserved.');
}

async function status() {
  const c = await credentials();
  const rendered = await access(envFile).then(() => true, () => false);
  console.log(`Realm issuer: ${ISSUER}`);
  console.log(`Secrets rendered: ${rendered ? 'yes' : 'no (run npm run auth:start)'}`);
  console.log(`Backend client secret configured: ${c.keycloakBackendSecret ? 'yes' : 'no'}`);
  if (!(await dockerAvailable())) { console.log('Docker: not available'); return; }
  try {
    const document = await (await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(3000) })).json();
    console.log(`Realm reachable: ${document.issuer === ISSUER ? 'yes' : 'unexpected issuer'}`);
  } catch { console.log('Realm reachable: no'); }
}

const action = process.argv[2];
if (action === 'stop') await stop();
else if (action === 'status') await status();
else await start();
