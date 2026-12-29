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
// Knowl's optional @huggingface/transformers comes too: a store with vector search on answers every query with an error without it
const deps = JSON.parse(fs.readFileSync(`${root}packages/server/package.json`, 'utf8')).dependencies;
const pin = deps['@dat999zx/knowl'];
const web = ['@mozilla/readability', 'linkedom', 'unpdf'].map((d) => `${d}@${deps[d]}`); // the page and PDF readers, with their own deps
const libsqlOpt = JSON.parse(fs.readFileSync(`${root}node_modules/libsql/package.json`, 'utf8')).optionalDependencies;
const plat = Object.keys(libsqlOpt).find((n) => n.startsWith(`@libsql/${process.platform}-${process.arch}`));
if (!plat) { console.error(`no libsql package for ${process.platform}-${process.arch}`); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-stage-'));
const npm = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--prefix', tmp, `@dat999zx/knowl@${pin}`, `${plat}@${libsqlOpt[plat]}`, ...web], { stdio: 'inherit', shell: true });
if (npm.status !== 0) { console.error('npm install of the memory backend and web readers failed'); process.exit(1); }
// onnxruntime-node carries every platform (about 290 MB): only this one's stays. The web build is for browsers: Node never loads it.
const ort = `${tmp}/node_modules/onnxruntime-node/bin`;
for (const napi of fs.readdirSync(ort)) for (const os of fs.readdirSync(`${ort}/${napi}`)) for (const arch of fs.readdirSync(`${ort}/${napi}/${os}`)) {
  if (os !== process.platform || arch !== process.arch) fs.rmSync(`${ort}/${napi}/${os}/${arch}`, { recursive: true });
}
fs.rmSync(`${tmp}/node_modules/onnxruntime-web`, { recursive: true, force: true });
// After the cuts above, so a missing part stops the build here, not a person's memory search. In tmp, not in stage/: there Node would find the repo's own node_modules.
const loads = spawnSync(process.execPath, ['--input-type=module', '-e', "await import('@huggingface/transformers')"], { cwd: tmp, stdio: 'inherit' });
fs.cpSync(`${tmp}/node_modules`, `${to}/node_modules`, { recursive: true });
fs.rmSync(tmp, { recursive: true, force: true });
if (loads.status !== 0) { console.error('the search part of the memory backend does not load from the stage'); process.exit(1); }
cp('packages/server/THIRD-PARTY-NOTICES.md', 'THIRD-PARTY-NOTICES.md');
console.log('staged');
