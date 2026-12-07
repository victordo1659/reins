// Builds Reins and packs the server into bench/public/dist/reins-ai-<v>.tgz for the Harbor agent.
// Run from anywhere: node bench/public/bundle.mjs
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'bench', 'public', 'dist');
const sh = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

sh('npm run build');
if (!existsSync(join(root, 'packages', 'app', 'dist', 'index.html'))) {
  console.error('packages/app/dist is missing after the build. The package would ship without the app. Stopping.');
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
sh(`npm pack -w packages/server --pack-destination "${dist}"`);

const tgz = readdirSync(dist).filter((f) => f.endsWith('.tgz'));
if (tgz.length !== 1) {
  console.error(`Expected one .tgz in ${dist}, found ${tgz.length}.`);
  process.exit(1);
}
const bytes = readFileSync(join(dist, tgz[0]));
console.log(`${tgz[0]}  ${bytes.length} bytes  sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
