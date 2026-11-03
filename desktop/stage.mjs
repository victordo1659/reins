// Copies what the app runs into stage/: the built server, the UI, and the three runtime deps (same set as packages/server/pack.mjs).
import fs from 'node:fs';
const root = '../';
const to = 'stage/server';
for (const need of ['packages/server/dist', 'packages/app/dist', 'packages/core/dist']) {
  if (!fs.existsSync(root + need)) { console.error(`${need} is missing: run npm run build in the repo root first.`); process.exit(1); }
}
fs.rmSync('stage', { recursive: true, force: true });
const cp = (from, dest) => fs.cpSync(root + from, `${to}/${dest}`, { recursive: true });
cp('packages/server/dist', 'dist');
cp('packages/server/catalog', 'catalog');
cp('packages/server/package.json', 'package.json');
cp('packages/app/dist', 'app');
cp('packages/core/dist', 'node_modules/@reins/core/dist');
cp('packages/core/package.json', 'node_modules/@reins/core/package.json');
for (const d of ['picomatch', 'yaml']) cp(`node_modules/${d}`, `node_modules/${d}`);
console.log('staged');
