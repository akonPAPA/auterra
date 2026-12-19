// Create a development-only Medusa administrator with a random password saved in ignored local configuration.
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { localConfig, root, run } from './local.mjs';

/** Provision the local administrator once without printing credentials to the terminal or repository. */
async function provision() {
  const config = await localConfig();
  if (config.adminCreated) { console.log('Local administrator already provisioned.'); return; }
  config.adminEmail = 'admin@auterra.local';
  config.adminPassword ||= randomBytes(24).toString('base64url');
  await writeFile(path.join(root, 'data/local-config.json'), JSON.stringify(config, null, 2));
  await run(process.execPath, [path.join(root, 'node_modules/@medusajs/cli/cli.js'), 'user', '-e', config.adminEmail, '-p', config.adminPassword], { cwd: path.join(root, 'apps/commerce') });
  config.adminCreated = true;
  await writeFile(path.join(root, 'data/local-config.json'), JSON.stringify(config, null, 2));
  console.log('Local administrator created. Credentials remain in data/local-config.json.');
}
await provision();
