import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const { parse } = createRequire(new URL('../bot/package.json', import.meta.url))('dotenv');
const config = parse(readFileSync(path.join(root, '.env'), 'utf8'));
if (!config.CLOUDFLARE_API_TOKEN || !config.CLOUDFLARE_ACCOUNT_ID) throw new Error('Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in .env. Values are never printed.');
if (!config.DASHBOARD_BRIDGE_KEY || config.DASHBOARD_BRIDGE_KEY.length < 32) throw new Error('Run scripts/configure-dashboard.mjs first.');
const wrangler = path.join(root, 'web/node_modules/wrangler/bin/wrangler.js');
const environment = { ...process.env, CLOUDFLARE_API_TOKEN: config.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: config.CLOUDFLARE_ACCOUNT_ID, WRANGLER_SEND_METRICS: 'false' };
function command(args, input) {
  const result = spawnSync(process.execPath, [wrangler, ...args], { cwd: path.join(root, 'web'), env: environment, input,
    stdio: input ? ['pipe', 'inherit', 'inherit'] : 'inherit', windowsHide: true });
  if (result.status !== 0) throw new Error('Cloudflare deployment did not complete. Existing credentials were not printed.');
}
if (process.argv.includes('--check')) command(['whoami']);
else {
  command(['deploy']);
  command(['secret', 'bulk'], JSON.stringify({ DASHBOARD_BRIDGE_KEY: config.DASHBOARD_BRIDGE_KEY }));
  console.log('Cloudflare Dashboard deployed; bridge secret sent through stdin only.');
}
