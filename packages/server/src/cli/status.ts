import type { CliCommand } from '../cli-command.js';
import { agentState } from '../agent-state.js';
import { connect } from '../cli-host.js';

interface Chat { cwd: string; title: string; status: string; updatedAt: number; open?: Array<{ prompt: string; plain?: string }> }

const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

export const command: CliCommand = {
  name: 'status',
  usage: ['  reins status   (what is running or waiting for you; never starts Reins)'],
  order: 40,
  async run(c) {
    const host = await connect(c, { start: false });
    if (host === 'dead') return 1;
    if (host === 'none') {
      c.out('Reins is not running, so nothing is running.');
      return 0;
    }
    try {
      const state = await host.call<{ sessions: Chat[] }>('GET', '/api/state');
      const live = (state.json?.sessions ?? [])
        .map((s) => ({ s, at: agentState(s.status, s.open?.length ?? 0) }))
        .filter((x) => x.at !== 'over')
        .sort((a, b) => Number(b.at === 'need') - Number(a.at === 'need') || b.s.updatedAt - a.s.updatedAt);
      if (live.length === 0) {
        c.out('Nothing is running.');
        return 0;
      }
      for (const { s, at } of live) {
        const q = s.open?.[0];
        c.out(at === 'need' ? `needs you  ${folderName(s.cwd)}  ${s.title}: ${((q?.plain ?? q?.prompt) ?? 'waiting').split('\n')[0]}` : `running    ${folderName(s.cwd)}  ${s.title}`);
      }
      c.out('Open the app to answer: reins');
      return 0;
    } finally {
      await host.close();
    }
  },
};
