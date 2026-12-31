// Skip leaves the loop or step at work and the run goes on; what the user types reaches the helper at work, never a judge.
import { describe, expect, it } from 'vitest';
import { FakeEngine, Run, parseWorkflow, type QueuedCard, type SubagentOpen } from '@reins/core';
import { usePack } from './pack-helper.js';

usePack();

const head = '---\nreins: 1\nname: t\nbudget: { turns: 40, minutes: 9 }\nalways: []\n---\n\n';

/** Runs `text`; `during` is called while the turn of a step is open. An interrupt ends that turn. */
async function play(text: string, during: Record<string, (run: Run, open: SubagentOpen) => void>) {
  const p = parseWorkflow(text);
  expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const seen: string[] = [];
  const sent: string[] = [];
  const engine = new FakeEngine([]);
  const session = (name: () => string, o?: SubagentOpen) => {
    let cut = () => {};
    return {
      sessionId: `s-${name()}`,
      turn: async (t: string) => {
        const step = name();
        seen.push(step);
        sent.push(String(t));
        const stopped = new Promise<void>((r) => { cut = r; });
        const hook = during[step];
        if (hook) {
          delete during[step];
          setTimeout(() => hook(run, o!), 0);
          await Promise.race([stopped, new Promise((r) => setTimeout(r, 50))]);
        }
        return { text: 'REINS: done', events: [], cost: 0.01 };
      },
      interrupt: async () => cut(),
      close: async () => {},
    };
  };
  engine.open = async () => session(() => 'main') as never;
  const run: Run = new Run({
    workflow: p.workflow!, engine, commandRunner: async () => ({ exitCode: 1, stdout: '', stderr: '' }), now: () => 1, judge: async () => false,
    openSubagent: async (o) => ({ session: session(() => o.step, o) as never }),
  });
  for (let i = 0; i < 60 && run.status === 'running'; i++) await run.step();
  return { run, seen, sent, skipped: run.getEvents().filter((e) => e.type === 'step_skipped').map((e) => e.data.step) };
}
const skip = (run: Run) => { expect(run.skip()).toBeUndefined(); };

describe('Skip', () => {
  it('leaves one step and goes on; the next turn is told', async () => {
    const r = await play(`${head}## subagent\nid: one\n\n> go\n\n## phase Two\n\nfinish\n`, { one: skip });
    expect([r.seen, r.skipped, r.run.status]).toEqual([['one', 'main'], ['one'], 'done']);
    expect(r.sent[1]).toContain('The user skipped');
  });
  it('leaves the whole loop, not only this pass of it', async () => {
    const r = await play(`${head}## repeat\nid: loop\nuntil: \`npm test\` passes\nmax: 30\n\n### subagent\nid: fix\n\n> fix it\n\n## subagent\nid: after\n\n> go\n`, { fix: skip });
    expect([r.seen, r.skipped, r.run.status]).toEqual([['fix', 'after'], ['fix'], 'done']);
  });
  it('a loop out of tries: Skip goes on after it', async () => {
    const r = await play(`${head}## repeat\nid: loop\nuntil: \`npm test\` passes\nmax: 2\n\n### subagent\nid: fix\n\n> fix it\n\n## subagent\nid: after\n\n> go\n`, {});
    expect(r.run.status).toBe('paused');
    expect(r.run.skip()).toBeUndefined();
    for (let i = 0; i < 9 && r.run.status === 'running'; i++) await r.run.step();
    expect([r.seen, r.run.status]).toEqual([['fix', 'fix', 'after'], 'done']);
  });
  it('never passes an approval', async () => {
    const r = await play(`${head}## subagent\nid: one\n\n> go\n\n## gate\nid: ok\n\n> fine?\n\n## subagent\nid: ship\n\n> ship\n`, { one: skip });
    expect([r.seen, r.run.status]).toEqual([['one'], 'paused']);
    expect(r.run.skip()).toContain('Skip cannot');
    expect(r.run.status).toBe('paused');
  });
  it('in the rounds of a whole playbook (a loop with loops inside) it skips the step, not the rest of the playbook', async () => {
    const r = await play(`${head}## repeat\nid: rounds\nuntil: \`npm test\` passes\nmax: 1\n\n### subagent\nid: plan\n\n> plan\n\n### repeat\nid: loop\nuntil: \`npm test\` passes\nmax: 3\n\n#### subagent\nid: fix\n\n> fix it\n\n### subagent\nid: show\n\n> show\n`, { plan: skip, fix: skip });
    expect([r.seen, r.skipped]).toEqual([['plan', 'fix', 'show'], ['plan', 'fix']]);
  });
  it('goes to an approval further on in the loop, not past it', async () => {
    const r = await play(`${head}## repeat\nid: loop\nuntil: \`npm test\` passes\nmax: 3\n\n### subagent\nid: fix\n\n> fix it\n\n### gate\nid: ok\n\n> fine?\n\n## subagent\nid: ship\n\n> ship\n`, { fix: skip });
    expect([r.seen, r.skipped, r.run.status]).toEqual([['fix'], ['fix'], 'paused']);
  });
  it('Stop wins over a Skip that is on its way', async () => {
    const r = await play(`${head}## subagent\nid: one\n\n> go\n\n## subagent\nid: two\n\n> go\n`, { one: (run) => { run.skip(); run.queueCard('', 'stop'); } });
    expect([r.seen, r.skipped, r.run.status]).toEqual([['one'], [], 'paused']);
  });
});

describe('a message during a run', () => {
  const text = (attrs = '') => `${head}## subagent\nid: one\n${attrs}\n> go\n\n## subagent\nid: two\n\n> go\n`;
  it('reaches the helper at work', async () => {
    let got: QueuedCard[] = [];
    await play(text(), { one: (run, o) => { run.queueCard('use blue'); got = o.pendingCards?.() ?? []; } });
    expect(got).toEqual(['use blue']);
  });
  it('is not given to a judge', async () => {
    let has: unknown = 1;
    await play(text('blind: yes\n'), { one: (_run, o) => { has = o.pendingCards; } });
    expect(has).toBeUndefined();
  });
});
