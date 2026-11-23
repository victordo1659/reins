import type { CliCommand } from '../cli-command.js';
import { askLine } from '../cli-terminal.js';
import { beginLogin, endLogin } from '../login.js';
import type { LoadedMod, ProviderManifest } from '../mods/types.js';

export const command: CliCommand = {
  name: 'login',
  usage: ['  reins login   (log in to your AI provider: opens a page, then asks for the code it shows)'],
  order: 125,
  async run(c) {
    if (!c.io.tty) {
      c.err('Run reins login in a terminal.');
      return 1;
    }
    // The provider whose manifest says how to log in from Reins (one entry with `authorize`).
    const found = c.mods.registry.ids('provider')
      .map((id) => ({ id, m: c.mods.registry.get<LoadedMod>('provider', id)?.manifest as ProviderManifest | undefined }))
      .flatMap(({ id, m }) => [m?.auth?.login ?? []].flat().filter((l) => l.authorize).map((spec) => ({ spec, label: m?.label || id })))[0];
    if (!found) {
      c.err('No provider here can log in from Reins.');
      return 1;
    }
    const pending = beginLogin(found.spec);
    c.out(`Open this address in your browser and log in:\n${pending.url}`);
    c.io.open?.(pending.url);
    const code = await askLine(c, 'Paste the code the page shows:');
    if (!code) {
      c.err('No code was given. Run reins login again.');
      return 1;
    }
    try {
      await endLogin(found.spec, c.dir, code, pending, c.io.fetch ? { fetch: c.io.fetch } : {});
    } catch (e) {
      c.err(e instanceof Error ? e.message : 'The login did not work.');
      return 1;
    }
    c.out(`Logged in to ${found.label}.`);
    return 0;
  },
};
