// A bundled provider reads the machine's own Claude login (a file in CLAUDE_CONFIG_DIR, an env token): a server test never sees the real ones.
// A test that needs a login writes a fake one in a temp folder of its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-no-login-'));
process.env.CLAUDE_CONFIG_DIR = dir;
process.env.CODEX_HOME = dir; // the same for the ChatGPT provider's Codex login file
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
process.on('exit', () => {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left for the OS temp cleaner */ }
});
