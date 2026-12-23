// Resolve local-only runtime configuration and run native tools without visible helper windows.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn } from 'node:child_process';
export const root = fileURLToPath(new URL('../', import.meta.url));

/** Load or create development secrets in the ignored local data directory. */
export async function localConfig() {
  const dir = path.join(root, 'data');
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, 'local-config.json');
  try { return JSON.parse(await readFile(target, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const config = { password: randomBytes(24).toString('hex'), gateway: randomBytes(32).toString('hex'), cookie: randomBytes(32).toString('hex'), jwt: randomBytes(32).toString('hex') };
    await writeFile(target, JSON.stringify(config, null, 2), { flag: 'wx' });
    return config;
  }
}

/** Ensure the local Keycloak credentials exist without printing them; shared with scripts/keycloak.mjs. */
export async function keycloakSecrets() {
  const config = await localConfig();
  let changed = false;
  for (const [key, bytes] of [['keycloakDbPassword', 24], ['keycloakAdminPassword', 24], ['keycloakBackendSecret', 32]]) {
    if (!config[key]) { config[key] = randomBytes(bytes).toString('base64url'); changed = true; }
  }
  config.keycloakAdmin ||= 'auterra-admin';
  if (changed) await writeFile(path.join(root, 'data/local-config.json'), JSON.stringify(config, null, 2));
  return config;
}

/** Wait for a child process and fail explicitly when a command exits unsuccessfully. */
export function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', windowsHide: true, ...options });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited ${code}`)));
  });
}

/** Write service-specific environment files without printing development secrets. */
export async function writeEnvironments() {
  const c = await keycloakSecrets();
  const db = `postgresql://auterra:${c.password}@127.0.0.1:55432/auterra_commerce`;
  let store = {};
  try { store = JSON.parse(await readFile(path.join(root, 'data/store-config.json'), 'utf8')); } catch { /* No store exists before the initial seed. */ }
  await writeFile(path.join(root, 'apps/commerce/.env'), `DATABASE_URL=${db}\nJWT_SECRET=${c.jwt}\nCOOKIE_SECRET=${c.cookie}\nGATEWAY_SECRET=${c.gateway}\nSTORE_CORS=http://127.0.0.1:3000\nADMIN_CORS=http://127.0.0.1:9000\nAUTH_CORS=http://127.0.0.1:9000,http://127.0.0.1:3000\nKEYCLOAK_URL=http://127.0.0.1:8080\nKEYCLOAK_REALM=auterra\nKEYCLOAK_BACKEND_CLIENT_ID=auterra-backend\nKEYCLOAK_BACKEND_CLIENT_SECRET=${c.keycloakBackendSecret}\n`);
  await writeFile(path.join(root, 'apps/storefront/.env.local'), `COMMERCE_URL=http://127.0.0.1:9000\nGATEWAY_SECRET=${c.gateway}\nSESSION_SECRET=${c.cookie}\nSTOREFRONT_ORIGIN=http://127.0.0.1:3000\nMEDUSA_REGION_ID=${store.region || ''}\nMEDUSA_PUBLISHABLE_KEY=${store.publishableKey || ''}\nKEYCLOAK_ISSUER=http://127.0.0.1:8080/realms/auterra\nKEYCLOAK_CLIENT_ID=auterra-storefront\nKEYCLOAK_REDIRECT_URI=http://127.0.0.1:3000/api/auth/callback\n`);
}
