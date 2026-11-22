import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

export default defineConfig({
  resolve: {
    // Tests run core from source; the built `reins` bin uses core's dist (package.json main).
    alias: { '@reins/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) },
  },
  test: {
    passWithNoTests: true,
    environment: 'node',
    fileParallelism: false,
    // Server tests spawn real child processes (fake claude, MCP server); on a busy Windows box that
    // outruns vitest's 5 s default and flakes. Nothing here should need more than this.
    testTimeout: 30_000,
    // One project per package, so a setup file runs for ONE package only (a global `setupFiles` would run in every test file).
    // The app's setup fills its kinds from the same builder the server's `GET /api/kinds` uses; core's registers the default pack (M3 Task 1); the server has none.
    projects: [
      { extends: true, test: { name: 'core', include: ['packages/core/test/**/*.test.ts'], setupFiles: ['packages/core/test/setup-pack.ts'] } },
      // The same core tests with every pack block marked as a Customize copy of it (`builtin`, no `pack`): a copy must run as the built-in does (see packages/core/test/pack.ts).
      { extends: true, test: { name: 'core-copy', include: ['packages/core/test/**/*.test.ts'], setupFiles: ['packages/core/test/setup-pack.ts'], env: { REINS_PACK_MARK: 'copy' } } },
      // A bundled provider reads the machine's own login file and env token: server tests never see the real ones (a test that needs a login makes a fake one).
      // ponytail: live tests (*.real.test.ts, run by name, never by test-affected) keep the real login; a run that mixes both gives the live ones none.
      { extends: true, test: { name: 'server', include: ['packages/server/test/**/*.test.ts', 'test/**/*.test.ts'], env: process.argv.some((a) => a.includes('.real.')) ? {} : { CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), 'reins-tests-no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' } } },
      { extends: true, test: { name: 'app', include: ['packages/app/test/**/*.test.ts'], setupFiles: ['packages/app/test/setup-kinds.ts'] } },
    ],
  },
});
