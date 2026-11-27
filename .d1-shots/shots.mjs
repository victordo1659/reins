// Screenshots of the Marketplace for the D1 look check. Run: node .d1-shots/shots.mjs <out dir>. Fake logins in a temp home only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const R = 'E:/coding/reins-wt-w15/';
const imp = (p) => import(pathToFileURL(R + p).href);
const { chromium } = await imp('node_modules/playwright/index.mjs');
const { startMods, keyEnvNames, makeEngineFrom } = await imp('packages/server/dist/engines.js');
const { Redactor } = await imp('packages/server/dist/secrets.js');
const { startServer } = await imp('packages/server/dist/server.js');
const { openStore } = await imp('packages/server/dist/store.js');

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reins-shots-'));
const dir = path.join(root, '.reins');
fs.mkdirSync(path.join(dir, 'logins'), { recursive: true });
fs.writeFileSync(path.join(dir, 'logins', 'claude-sub.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake', refreshToken: 'fake', expiresAt: Date.now() + 36e5 } }));
fs.writeFileSync(path.join(dir, 'logins', 'chatgpt-sub.json'), JSON.stringify({ tokens: { access_token: 'fake', refresh_token: 'fake' } }));
const env = { CLAUDE_CONFIG_DIR: path.join(root, 'no-login'), CLAUDE_CODE_OAUTH_TOKEN: '' };
const mods = await startMods({ dir, env });
const redactor = new Redactor({ home: dir, env, keyEnvNames: () => keyEnvNames(mods) });
const store = openStore(':memory:');
const probe = { installed: true, version: '2.1.281', loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] };
const srv = await startServer({ store, dir, appDir: R + 'packages/app/dist', mods, env, redactor, probe: async () => probe, makeEngine: makeEngineFrom(mods, { env, home: dir }, (id, o) => store.hasConsent(id, o)) });

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const shot = (n) => page.screenshot({ path: path.join(out, n + '.png') });

await page.goto(srv.url);
const welcome = page.getByRole('dialog', { name: 'Welcome to Reins' });
await welcome.waitFor();
await page.waitForTimeout(800);
await shot('1-welcome');
await welcome.locator('li.mrow[data-id="chatgpt-sub"] .mpick').click();
await page.waitForTimeout(500);
await shot('2-welcome-detail');
await welcome.getByRole('button', { name: 'Not now' }).click();

for (const theme of ['dark', 'light']) {
  await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
  await page.getByRole('button', { name: 'Marketplace', exact: true }).click();
  const m = page.getByRole('dialog', { name: 'Marketplace' });
  await m.waitFor();
  await page.waitForTimeout(600);
  await shot(`3-installed-${theme}`);
  await m.locator('li.mrow[data-id="claude-sub"] .mpick').click();
  await page.waitForTimeout(400);
  await shot(`4-installed-detail-${theme}`);
  if (theme === 'dark') {
    await m.getByRole('tab', { name: /^Browse/ }).click();
    await page.waitForTimeout(500);
    await shot('5-browse');
    await m.locator('li.mrow[data-id="deepseek"] .mpick').click();
    await page.waitForTimeout(400);
    await shot('6-browse-detail');
    await m.getByRole('tab', { name: /^Installed/ }).click();
    await m.getByRole('navigation', { name: 'Kinds' }).getByRole('button', { name: /^All/ }).click();
    await page.waitForTimeout(400);
    await shot('7-installed-all');
  }
  await m.getByRole('button', { name: 'Close', exact: true }).click();
}
console.log('errors:', JSON.stringify(errors));
await browser.close();
await srv.close();
store.close();
mods.dispose();
fs.rmSync(root, { recursive: true, force: true });
