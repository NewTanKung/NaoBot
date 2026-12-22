import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const { parse } = createRequire(new URL('../bot/package.json', import.meta.url))('dotenv');
const filename = path.join(root, '.env');
const original = readFileSync(filename, 'utf8'), env = parse(original);
if (!env.DISCORD_CLIENT_SECRET) throw new Error('Add DISCORD_CLIENT_SECRET to .env first; never paste it into chat.');
const settings = {
  DASHBOARD_ENABLED: 'true', DASHBOARD_PORT: env.DASHBOARD_PORT || '3000',
  DASHBOARD_PUBLIC_URL: 'https://nao.nisapakul.com', DASHBOARD_OWNER_IDS: '675493044279312384',
  DASHBOARD_SESSION_SECRET: env.DASHBOARD_SESSION_SECRET?.length >= 32 ? env.DASHBOARD_SESSION_SECRET : randomBytes(48).toString('base64url'),
  DASHBOARD_BRIDGE_KEY: env.DASHBOARD_BRIDGE_KEY?.length >= 32 ? env.DASHBOARD_BRIDGE_KEY : randomBytes(48).toString('base64url'),
  DASHBOARD_CONNECTOR: 'true',
};
let updated = original;
for (const [key, value] of Object.entries(settings)) {
  const pattern = new RegExp(`^${key}=.*$`, 'gm');
  updated = pattern.test(updated) ? updated.replace(pattern, `${key}=${value}`) : `${updated.trimEnd()}\n${key}=${value}\n`;
}
mkdirSync(path.join(root, 'data/runtime'), { recursive: true });
writeFileSync(path.join(root, 'data/runtime', `env-before-dashboard-${Date.now()}.bak`), original, { mode: 0o600 });
writeFileSync(`${filename}.dashboard.tmp`, updated, { mode: 0o600 }); renameSync(`${filename}.dashboard.tmp`, filename);
console.log('Dashboard configured. Secrets preserved/generated locally; no values printed.');
