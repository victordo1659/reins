// Build step after tsc: copies every file of every src/mods/**/mod.json folder that is not a .ts file into dist/mods, then fails when the two mod.json counts differ.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const from = path.join(root, 'src', 'mods');
const to = path.join(root, 'dist', 'mods');

const manifests = (dir) =>
  !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { recursive: true }).filter((f) => path.basename(f) === 'mod.json').map(String).sort();

const src = manifests(from);
// A renamed or deleted mod must not linger in dist/mods from an earlier build.
for (const f of manifests(to)) if (!src.includes(f)) fs.rmSync(path.dirname(path.join(to, f)), { recursive: true, force: true });
for (const f of src) {
  // The whole mod folder but its source: the compiled code is dist's own, the manifest, the template files and the word tables come from here.
  const dir = path.dirname(f);
  for (const name of fs.readdirSync(path.join(from, dir), { recursive: true, withFileTypes: true })) {
    if (!name.isFile() || name.name.endsWith('.ts')) continue;
    const rel = path.join(dir, path.relative(path.join(from, dir), path.join(name.parentPath, name.name)));
    fs.mkdirSync(path.dirname(path.join(to, rel)), { recursive: true });
    fs.copyFileSync(path.join(from, rel), path.join(to, rel));
  }
}
// The mods guide ships in the package (it is under dist, which `files` lists), next to the bundled mods.
fs.copyFileSync(path.join(from, 'README.md'), path.join(to, 'README.md'));
const built = manifests(to);
if (built.length !== src.length) {
  console.error(`copy-mods: src/mods has ${src.length} mod.json files but dist/mods has ${built.length}. A mod is missing from the build.`);
  process.exit(1);
}
console.log(`copy-mods: ${src.length} mods copied to dist/mods`);