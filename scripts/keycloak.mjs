// Local Keycloak lifecycle for development.
// Two supported runtimes, chosen automatically:
//   1. Docker Compose (preferred when Docker is installed) — infra/keycloak/compose.yml.
//   2. Native distribution (Windows/Linux without Docker) — downloaded once into data/keycloak-dist.
// Both import the same realm template, so the application contract does not depend on the runtime.
import { readFile, writeFile, access, mkdir, rm, readdir, rename, open, cp } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { root, keycloakSecrets, run } from './local.mjs';

const infraDir = path.join(root, 'infra/keycloak');
const composeFile = path.join(infraDir, 'compose.yml');
const realmTemplate = path.join(infraDir, 'auterra-realm.json');
const themeDir = path.join(infraDir, 'themes', 'auterra');
const envFile = path.join(root, 'data/keycloak.env');
const realmFile = path.join(root, 'data/keycloak-realm.json');
const nativeDir = path.join(root, 'data/keycloak-dist');
const nativeLog = path.join(root, 'data/keycloak.log');
const nativePid = path.join(root, 'data/keycloak.pid');
const ISSUER = 'http://127.0.0.1:8080/realms/auterra';
const VERSION = '26.4.0';
const isWindows = process.platform === 'win32';

/** Run Docker Compose with the rendered env file and stream its output. */
function compose(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', '--env-file', envFile, '-f', composeFile, ...args], { cwd: infraDir, stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`docker compose exited ${code}`))));
  });
}

/** Detect an installed Docker CLI without treating a stopped daemon as a missing tool. */
async function dockerAvailable() {
  return new Promise((resolve) => {
    const child = spawn('docker', ['--version'], { stdio: 'ignore', windowsHide: true });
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
async function waitForRealm(timeoutMs = 180000) {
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

/** Download the archive with a system tool; Node's fetch has a 10 s connect timeout that large CDN redirects exceed. */
async function download(url, target) {
  if (isWindows) {
    await run('powershell', ['-NoProfile', '-Command', `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${target}' -MaximumRedirection 5`]);
  } else {
    await run('curl', ['-fsSL', '--retry', '3', '-o', target, url]);
  }
  await access(target);
}

/** Move the versioned root folder's contents up one level, so bin/kc.* is where we expect it. */
async function flattenDistribution() {
  const nested = path.join(nativeDir, `keycloak-${VERSION}`);
  if (!(await access(path.join(nested, 'bin')).then(() => true, () => false))) return;
  for (const entry of await readdir(nested)) {
    await rename(path.join(nested, entry), path.join(nativeDir, entry)).catch(async () => {
      // A partially extracted tree can already contain the target; merge rather than abort.
      await rm(path.join(nativeDir, entry), { recursive: true, force: true });
      await rename(path.join(nested, entry), path.join(nativeDir, entry));
    });
  }
  await rm(nested, { recursive: true, force: true });
}

/** Download with bounded retries; large release redirects can drop the connection mid-stream. */
async function downloadWithRetry(url, target, attempts = 3) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try { await download(url, target); return; }
    catch (error) {
      if (attempt === attempts) throw error;
      console.log(`Download attempt ${attempt} failed; retrying ...`);
      await rm(target, { force: true });
      await new Promise((resolve) => setTimeout(resolve, 3000 * attempt));
    }
  }
}

/** Download and unpack the official distribution once; it is git-ignored like the local database. */
async function ensureNativeDistribution() {
  const entry = path.join(nativeDir, 'bin', isWindows ? 'kc.bat' : 'kc.sh');
  // A previous run may have extracted successfully but not yet been flattened.
  await flattenDistribution();
  try { await access(entry); return entry; }
  catch { /* First run on this machine. */ }

  const archive = path.join(root, 'data', `keycloak-${VERSION}.zip`);
  const url = `https://github.com/keycloak/keycloak/releases/download/${VERSION}/keycloak-${VERSION}.zip`;
  console.log(`Downloading Keycloak ${VERSION} (about 160 MB, once) ...`);
  await downloadWithRetry(url, archive);

  await mkdir(nativeDir, { recursive: true });
  if (isWindows) {
    // Expand-Archive keeps this dependency-free on Windows; tar handles it on other platforms.
    await run('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${nativeDir}' -Force`]);
  } else {
    await run('unzip', ['-q', '-o', archive, '-d', nativeDir]);
  }
  await rm(archive, { force: true });
  await flattenDistribution();
  await access(entry);
  return entry;
}

/** Start the native distribution in dev mode with the rendered realm import. */
async function startNative(entry) {
  const c = await credentials();
  await mkdir(path.join(nativeDir, 'data', 'import'), { recursive: true });
  await writeFile(path.join(nativeDir, 'data', 'import', 'auterra-realm.json'), await readFile(realmFile, 'utf8'));
  // Redirect straight to a file descriptor: piped stdio is lost once the detached parent exits.
  const out = await open(nativeLog, 'a');
  // Pin the hostname so the issuer is exactly KEYCLOAK_ISSUER, regardless of which loopback alias is used.
  const child = spawn(entry, ['start-dev', '--import-realm', '--http-port=8080', '--hostname=http://127.0.0.1:8080'], {
    cwd: nativeDir,
    windowsHide: true,
    detached: true,
    shell: isWindows,
    stdio: ['ignore', out.fd, out.fd],
    env: {
      ...process.env,
      KC_BOOTSTRAP_ADMIN_USERNAME: c.keycloakAdmin,
      KC_BOOTSTRAP_ADMIN_PASSWORD: c.keycloakAdminPassword,
      KC_DB: 'dev-file',
      KC_HEALTH_ENABLED: 'true',
      KC_LOG_LEVEL: 'INFO',
    },
  });
  child.unref();
  await writeFile(nativePid, String(child.pid));
  return child.pid;
}

/** Copy the login theme into the native distribution; dev mode serves theme edits without a restart. */
async function syncNativeTheme() {
  const target = path.join(nativeDir, 'themes', 'auterra');
  await rm(target, { recursive: true, force: true });
  await cp(themeDir, target, { recursive: true });
}

/**
 * Apply branding settings to a realm that already exists: --import-realm skips existing realms,
 * so template changes would otherwise never reach a developer's running database.
 */
async function applyRealmBranding() {
  const c = await credentials();
  const template = JSON.parse(await readFile(realmTemplate, 'utf8'));
  const base = new URL(ISSUER).origin;
  const tokenResponse = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: c.keycloakAdmin, password: c.keycloakAdminPassword }),
    signal: AbortSignal.timeout(10000),
  });
  const { access_token: token } = await tokenResponse.json().catch(() => ({}));
  if (!token) {
    console.log(`Realm branding not applied: admin sign-in failed (${tokenResponse.status}).`);
    return;
  }
  const branding = {
    displayName: template.displayName,
    loginTheme: template.loginTheme,
    internationalizationEnabled: template.internationalizationEnabled,
    supportedLocales: template.supportedLocales,
    defaultLocale: template.defaultLocale,
  };
  const response = await fetch(`${base}/admin/realms/${template.realm}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(branding),
    signal: AbortSignal.timeout(10000),
  });
  console.log(response.ok ? `Realm branding applied: theme "${branding.loginTheme}", locale ${branding.defaultLocale}.` : `Realm branding not applied (${response.status}).`);
}

/** Read the recorded native process id, if the file exists. */
async function readNativePid() {
  try { return Number((await readFile(nativePid, 'utf8')).trim()) || null; }
  catch { return null; }
}

/** Stop the native process recorded in the pid file, without touching anything else on the machine. */
async function stopNative() {
  const pid = await readNativePid();
  if (!pid) { console.log('No native Keycloak process recorded; nothing to stop.'); return; }
  try {
    if (isWindows) await run('taskkill', ['/PID', String(pid), '/T', '/F']);
    else process.kill(pid, 'SIGTERM');
    console.log(`Native Keycloak stopped (pid ${pid}).`);
  } catch {
    console.log('Native Keycloak process was already stopped.');
  }
  await rm(nativePid, { force: true });
}

async function start() {
  await render();
  if (await dockerAvailable()) {
    await compose(['up', '-d']);
    const document = await waitForRealm();
    await applyRealmBranding();
    console.log(`Keycloak realm ready (Docker): ${document.issuer}`);
    return;
  }
  console.log('Docker is not available; using the native Keycloak distribution.');
  const entry = await ensureNativeDistribution();
  await syncNativeTheme();
  const running = await readNativePid();
  if (running) {
    try {
      const document = await waitForRealm(6000);
      await applyRealmBranding();
      console.log(`Keycloak realm already running (pid ${running}): ${document.issuer}`);
      return;
    } catch { /* The recorded process is gone; start a fresh one. */ }
  }
  const pid = await startNative(entry);
  console.log(`Native Keycloak started (pid ${pid}); waiting for the realm import ...`);
  const document = await waitForRealm();
  await applyRealmBranding();
  console.log(`Keycloak realm ready (native): ${document.issuer}`);
  console.log('Credentials remain in data/local-config.json and data/keycloak.env (both ignored by git).');
}

async function stop() {
  if (await dockerAvailable()) { await compose(['down']); console.log('Keycloak stopped. Data volume is preserved.'); return; }
  await stopNative();
}

/** Report both runtimes honestly so a missing tool is visible rather than silently assumed. */
async function status() {
  const c = await credentials();
  const rendered = await access(envFile).then(() => true, () => false);
  const nativeEntry = await access(path.join(nativeDir, 'bin', isWindows ? 'kc.bat' : 'kc.sh')).then(() => true, () => false);
  console.log(`Realm issuer: ${ISSUER}`);
  console.log(`Secrets rendered: ${rendered ? 'yes' : 'no (run npm run auth:start)'}`);
  console.log(`Backend client secret configured: ${c.keycloakBackendSecret ? 'yes' : 'no'}`);
  console.log(`Docker: ${(await dockerAvailable()) ? 'available' : 'not available'}`);
  console.log(`Native distribution: ${nativeEntry ? 'installed' : 'not installed'}`);
  try {
    const document = await (await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(3000) })).json();
    console.log(`Realm reachable: ${document.issuer === ISSUER ? 'yes' : 'unexpected issuer'}`);
  } catch { console.log('Realm reachable: no'); }
}

const action = process.argv[2];
if (action === 'stop') await stop();
else if (action === 'status') await status();
else await start();
