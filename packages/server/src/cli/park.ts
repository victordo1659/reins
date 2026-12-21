import type { CliCommand } from '../cli-command.js';
import { connect } from '../cli-host.js';
import type { ParkItem, ParkState } from '../mods/park/park.js';

/** One line per item, in the words the Resume card uses. */
const WHAT: Record<ParkItem['what'], (i: ParkItem) => string> = {
  turn: () => 'a reply',
  scheduled: () => 'a scheduled run',
  run: (i) => `playbook run ${i.runId ?? ''}`.trim(),
  parallel: (i) => `parallel run ${i.parallelId ?? ''}`.trim(),
  background: (i) => `background command: ${i.bg?.command ?? ''}`,
};

export const command: CliCommand = {
  name: 'park',
  usage: ['  reins park   (stop the work and write where each chat is; resume it in the app. Never starts Reins)'],
  order: 41,
  async run(c) {
    const host = await connect(c, { start: false });
    if (host === 'dead') return 1;
    if (host === 'none') {
      c.err('Reins is not running.');
      return 1;
    }
    try {
      const r = await host.call<ParkState & { error?: string }>('POST', '/api/park', {});
      if (r.status >= 300) { c.err(r.json?.error ?? `The server answered ${r.status}.`); return 1; }
      const items = r.json?.items ?? [];
      c.out(items.length ? `Reins is parked. ${items.length} item${items.length === 1 ? '' : 's'} to resume:` : 'Reins is parked. Nothing was running.');
      for (const i of items) c.out(`  ${i.title || i.sessionId}: ${WHAT[i.what](i)}`);
      c.out('Open the app to resume: reins');
      return 0;
    } finally {
      await host.close();
    }
  },
};
