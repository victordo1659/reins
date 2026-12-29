import type { CliCommand } from '../cli-command.js';
import { askLine } from '../cli-terminal.js';
import { catchLogin } from '../login-catch.js';
import { beginLogin, endLogin } from '../login.js';
import { isWire } from '../mod-kinds/provider.js';
import type { LoadedMod, ProviderManifest } from '../mods/types.js';

export const command: CliCommand = {
  name: 'login',
  usage: ['  reins login [provider]   (log in to your AI provider: prints an address to open in your browser, then asks for the code the page shows)'],
  order: 125,
  async run(c) {
    if (!c.io.tty) {
      c.err('Run reins login in a terminal.');
      return 1;
    }
    // The providers whose manifest says how to log in from Reins (one entry with `authorize`).
    const can = c.mods.registry.ids('provider')
      .map((id) => ({ id, m: c.mods.registry.get<LoadedMod>('provider', id)?.manifest as ProviderManifest | undefined }))
      .filter(({ m }) => !m || !isWire(m))
      .flatMap(({ id, m }) => [m?.auth?.login ?? []].flat().filter((l) => l.authorize).map((spec) => ({ id, spec, label: m?.label || id })));
    if (!can.length) {
      c.err('No provider here can log in from Reins.');
      return 1;
    }
    const want = c.pos[0];
    const found = want ? can.find((x) => x.id === want) : can.length === 1 ? can[0] : undefined;
    if (!found) {
      c.err(`${want ? `${want} cannot log in from Reins.` : 'Several providers can log in.'} Run reins login <provider>, one of: ${can.map((x) => x.id).join(', ')}`);
      return 1;
    }
    const pending = beginLogin(found.spec);
    c.out(`Open this address in your browser and log in:\n${pending.url}`);
    const finish = (code: string) => endLogin(found.spec, c.dir, code, pending, c.io.fetch ? { fetch: c.io.fetch } : {});
    const message = `Logged in to ${found.label}.`;
    const stop = new AbortController();
    const caught = await catchLogin(found.spec.authorize!.redirect, (address) => finish(address).then(() => ({ ok: true, message }), (e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : '' })));
    void caught?.served.then(() => stop.abort());
    const code = await askLine(c, `${caught ? 'Reins goes on by itself when you have logged in. If it does not: ' : ''}Paste the code the page shows. If the page does not load, paste the address from the address bar.`, stop.signal);
    caught?.close();
    if (stop.signal.aborted) {
      c.out(message);
      return 0;
    }
    if (!code) {
      c.err('No code was given. Run reins login again.');
      return 1;
    }
    try {
      await finish(code);
    } catch (e) {
      c.err(e instanceof Error ? e.message : 'The login did not work.');
      return 1;
    }
    c.out(message);
    return 0;
  },
};
