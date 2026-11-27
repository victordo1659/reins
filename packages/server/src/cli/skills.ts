import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';

interface Row { id: string; kind: string; label: string; description?: string; installed: boolean; from?: string; note?: string; problems?: string[] }

const lineOf = (s: Row) => [s.label, s.from ?? '', s.installed ? '' : 'available', s.description ?? '', s.note?.startsWith('Hidden') ? '(hidden by your skill of the same name)' : '', ...(s.problems ?? [])].filter(Boolean).join('  ');
const hit = (s: Row, text: string) => [s.label, s.description ?? ''].some((v) => v.toLowerCase().includes(text.toLowerCase()));

export const command: CliCommand = {
  name: 'skills',
  usage: ['  reins skills [text]             (the skills Reins can use here and the ones to add; add and remove: reins mods add|remove skill:<name>)'],
  order: 61,
  async run(c) {
    const host = await connect(c, { start: true });
    if (host === 'dead' || host === 'none') return 1;
    try {
      const r = await host.call<{ mods: Row[]; chooser: Row[] }>('GET', `/api/mods?cwd=${encodeURIComponent(c.cwd)}`);
      if (r.status !== 200) { c.err(`Reins answered ${r.status}.`); return 1; }
      const text = c.pos.join(' ');
      for (const s of [...r.json.mods, ...r.json.chooser]) if (s.kind === 'skill' && (!text || hit(s, text))) c.out(lineOf(s));
      return 0;
    } finally {
      await host.release();
    }
  },
};
