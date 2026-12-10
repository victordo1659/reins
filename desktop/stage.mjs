// Copies what the app runs into stage/: the built server, the UI, and the runtime deps (same set as packages/server/pack.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
// the memory backend and the web readers: a clean install of the pinned Knowl plus libsql's platform package, and of the three web deps, so the app carries no dev tree
const deps = JSON.parse(fs.readFileSync(`${root}packages/server/package.json`, 'utf8')).dependencies;
const pin = deps['@dat999zx/knowl'];
const web = ['@mozilla/readability', 'linkedom', 'unpdf'].map((d) => `${d}@${deps[d]}`); // the page and PDF readers, with their own deps
const libsqlOpt = JSON.parse(fs.readFileSync(`${root}node_modules/libsql/package.json`, 'utf8')).optionalDependencies;
const plat = Object.keys(libsqlOpt).find((n) => n.startsWith(`@libsql/${process.platform}-${process.arch}`));
if (!plat) { console.error(`no libsql package for ${process.platform}-${process.arch}`); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-stage-'));
const npm = spawnSync('npm', ['install', '--omit=optional', '--no-audit', '--no-fund', '--prefix', tmp, `@dat999zx/knowl@${pin}`, `${plat}@${libsqlOpt[plat]}`, ...web], { stdio: 'inherit', shell: true });
if (npm.status !== 0) { console.error('npm install of the memory backend and web readers failed'); process.exit(1); }
fs.cpSync(`${tmp}/node_modules`, `${to}/node_modules`, { recursive: true });
fs.rmSync(tmp, { recursive: true, force: true });
cp('packages/server/THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-NOTICES.md');
console.log('staged');
