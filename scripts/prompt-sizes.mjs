// What the first request of a chat is made of. Build first (npm run build), close Reins, then run it in the folder to measure:
// node <repo>/scripts/prompt-sizes.mjs
// It costs one real model call and leaves one chat "yo" in the list. It prints numbers and fixed words only.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The only lines this script prints. Everything else, the reply too, is dropped. */
export const SIZE_LINE = /^size [a-z0-9 ()_-]+: (\d+ (chars|bytes|tokens)[a-z0-9 .,/]*|unknown)$/i;

export function run(cli, io) {
  const reins = (args, env) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  if (!reins(['status'], process.env).stdout?.includes('Reins is not running')) {
    io.err('Close Reins first (and build: npm run build). `reins status` did not say that Reins is not running, so nothing was sent.');
    return 1;
  }
  const lines = (reins(['ask', 'yo', '--no-review'], { ...process.env, REINS_SIZES: '1' }).stderr ?? '').split(/\r?\n/).filter((l) => SIZE_LINE.test(l));
  if (!lines.length) {
    io.err('No size lines came. Is the build new, and is the provider one that Reins calls itself (an API, not a CLI)? Try `reins ask yo --no-review` to see what it says.');
    return 1;
  }
  for (const l of lines) io.out(l);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(fileURLToPath(new URL('../packages/server/dist/cli.js', import.meta.url)), { out: (t) => console.log(t), err: (t) => console.error(t) });
}
