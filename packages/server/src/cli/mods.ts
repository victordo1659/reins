import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';

interface Card { id: string; kind: string; label: string; description?: string; installed: boolean; requires?: string[] }

const lineOf = (m: Card) => [m.id, m.kind, m.label, m.installed ? 'installed' : 'available', m.requires?.length ? `needs ${m.requires.join(',')}` : '', m.description ?? ''].filter(Boolean).join('  ');
const hit = (m: Card, text: string) => [m.id, m.label, m.description ?? ''].some((s) => s.toLowerCase().includes(text.toLowerCase()));

export const command: CliCommand = {
  name: 'mods',
  usage: [
    '  reins mods [search] [text]      (installed and available mods; text finds a word in id, label or description)',
    '  reins mods add <id> [<id>...]   (add: installs what it needs first)',
    '  reins mods remove <id>',
  ],
  order: 60,
  async run(c) {
    const [word, ...rest] = c.pos;
    const add = word === 'add';
    if ((add || word === 'remove') && (rest.length === 0 || (!add && rest.length > 1))) return c.usage();
    const host = await connect(c, { start: true });
    if (host === 'dead' || host === 'none') return 1;
    try {
      if (add) {
        const r = await host.call<{ results?: Array<{ id: string; ok: boolean; error?: string }>; error?: string }>('POST', '/api/mods/install', { ids: rest });
        if (!r.json?.results) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        for (const x of r.json.results) (x.ok ? c.out : c.err)(x.ok ? `${x.id}  added` : `${x.id}  ${x.error}`);
        return r.json.results.every((x) => x.ok) ? 0 : 1;
      }
      if (word === 'remove') {
        const r = await host.call<{ error?: string }>('DELETE', `/api/mods/${encodeURIComponent(rest[0]!)}`);
        if (r.status !== 200) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
        c.out(`${rest[0]}  removed`);
        return 0;
      }
      const r = await host.call<{ mods: Card[]; chooser: Card[] }>('GET', '/api/mods');
      if (r.status !== 200) { c.err(`Reins answered ${r.status}.`); return 1; }
      const text = (word === 'search' ? rest : c.pos).join(' '); // `reins mods search x` and `reins mods x` are the same
      for (const m of [...r.json.mods, ...r.json.chooser]) if (!text || hit(m, text)) c.out(lineOf(m));
      return 0;
    } finally {
      await host.release();
    }
  },
};
