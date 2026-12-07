// npm pack hooks for the published `reins` package: one install carries the CLI, the core and the UI.
// prepack copies them in as real files (npm will not bundle a hoisted workspace symlink); postpack removes them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const core = 'node_modules/@reins/core';
const docs = ['README.md', 'CHANGELOG.md'];
const web = ['@mozilla/readability', 'linkedom', 'unpdf'];
const wroteList = 'node_modules/.pack-web.json'; // what prepack installed for them, so postpack removes only that
if (process.argv[2] === 'pre') {
  for (const f of docs) fs.copyFileSync(`../../${f}`, f);
  fs.cpSync('../app/dist', 'app', { recursive: true });
  fs.cpSync('../core/dist', `${core}/dist`, { recursive: true });
  fs.copyFileSync('../core/package.json', `${core}/package.json`);
  // a global install leaves bundled-dir siblings empty, so bundle the runtime deps too (both have no deps of their own)
  for (const d of ['picomatch', 'yaml']) fs.cpSync(`../../node_modules/${d}`, `node_modules/${d}`, { recursive: true });
  // the page and PDF readers have deps of their own (linkedom's tree is nested), so they come from a clean install, as desktop/stage.mjs does
  const deps = JSON.parse(fs.readFileSync('package.json', 'utf8')).dependencies;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-pack-'));
  // npm pack runs this with npm_config_* set for the workspace, which sends the install there instead of to tmp
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toLowerCase().startsWith('npm_')));
  const npm = spawnSync('npm', ['install', '--omit=optional', '--no-audit', '--no-fund', '--prefix', tmp, ...web.map((d) => `${d}@${deps[d]}`)], { stdio: 'inherit', shell: true, env });
  if (npm.status !== 0) { console.error('npm install of the web readers failed'); process.exit(1); }
  const wrote = [];
  for (const d of fs.readdirSync(`${tmp}/node_modules`)) {
    if (d.startsWith('.') || fs.existsSync(`node_modules/${d}`)) continue; // never touch what npm put there
    fs.cpSync(`${tmp}/node_modules/${d}`, `node_modules/${d}`, { recursive: true });
    wrote.push(d);
  }
  fs.writeFileSync(wroteList, JSON.stringify(wrote));
  fs.rmSync(tmp, { recursive: true, force: true });
} else {
  for (const f of docs) fs.rmSync(f, { force: true });
  fs.rmSync('app', { recursive: true, force: true });
  // remove only what prepack wrote: an install npm put under node_modules (the memory backend's) must survive
  let wrote = [];
  try { wrote = JSON.parse(fs.readFileSync(wroteList, 'utf8')); } catch { /* prepack did not get that far */ }
  fs.rmSync(wroteList, { force: true });
  for (const d of ['@reins/core', 'picomatch', 'yaml', ...wrote]) fs.rmSync(`node_modules/${d}`, { recursive: true, force: true });
  for (const d of ['node_modules/@reins', 'node_modules/@mozilla', 'node_modules']) {
    try { fs.rmdirSync(d); } catch { /* not empty or already gone: leave it */ }
  }}
