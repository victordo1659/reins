// Runs the unpacked app once with --smoke and checks it renders. `npm run pack` first.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
const exe = { win32: 'release/win-unpacked/Reins.exe', darwin: fs.existsSync('release/mac-arm64') ? 'release/mac-arm64/Reins.app/Contents/MacOS/Reins' : 'release/mac/Reins.app/Contents/MacOS/Reins', linux: 'release/linux-unpacked/reins' }[process.platform];
// the app makes its own throwaway home for --smoke (main.mjs), so a real ~/.reins server is never touched
const r = spawnSync(exe, ['--smoke', '--no-sandbox'], { encoding: 'utf8', timeout: 90_000 });
console.log(r.stdout, r.stderr);
process.exit(r.stdout.includes('SMOKE OK') ? 0 : 1);
