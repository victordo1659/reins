import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';

export const command: CliCommand = {
  name: 'key',
  usage: ['  reins key <mod> <ENV>   (the key is read from stdin, one line; never give it as a word or flag)'],
  order: 65,
  async run(c) {
    // a third word or any flag may be the key itself: refuse before reading anything, and never print it back
    if (c.pos.length !== 2 || Object.keys(c.flags).length) return c.usage();
    const [id, env] = c.pos as [string, string];
    if (c.io.tty) { c.err('Pipe the key in on stdin. It is not typed here.'); return 1; }
    let text = '';
    for await (const chunk of c.io.stdin) text += String(chunk);
    const key = text.replace(/\r?\n$/, '');
    if (key.trim() === '') { c.err('No key came in on stdin.'); return 1; }
    if (/[\r\n]/.test(key)) { c.err('The key must be one line.'); return 1; }
    const host = await connect(c, { start: true });
    if (host === 'dead' || host === 'none') return 1;
    try {
      const r = await host.call<{ error?: string }>('PUT', `/api/mods/${encodeURIComponent(id)}/key`, { key, env });
      if (r.status !== 200) { c.err(r.json?.error ?? `Reins answered ${r.status}.`); return 1; }
      c.out(`${id}  key saved`);
      return 0;
    } finally {
      await host.release();
    }
  },
};
