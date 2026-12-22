import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
await build({ entryPoints: [fileURLToPath(new URL('../cloudflare/pages.js', import.meta.url))], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', outfile: fileURLToPath(new URL('../dist/_worker.js', import.meta.url)) });
writeFileSync(new URL('../dist/_routes.json', import.meta.url), JSON.stringify({ version: 1, include: ['/api/*', '/auth/*', '/_connector'], exclude: [] }));
writeFileSync(new URL('../dist/.assetsignore', import.meta.url), '_worker.js\n_routes.json\n');
