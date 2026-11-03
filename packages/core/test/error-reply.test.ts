// A step's reply the engine ended as an error (the CLI said "Not logged in", a provider failed) is no step output: the run pauses
// with the engine's words, and Resume runs the step again. Before, the run took the error words as the step's answer and finished done.
import { describe, it, expect } from 'vitest';
import { parseWorkflow } from '../src/format/parse.js';
import { Run } from '../src/run.js';
import { m2harness } from './m2-harness.js';

const wf = () => parseWorkflow('---\nreins: 1\nname: t\nbudget: { turns: 10, minutes: 10 }\nalways: []\n---\n\n## phase build\n> b\n').workflow!;
const drive = async (run: Run) => { for (let k = 0; k < 20 && run.status === 'running'; k++) await run.step(); };

describe('an error reply on a step', () => {
  it('pauses with the engine words, is no step output, and Resume runs the step again', async () => {
    const h = m2harness('E1');
    h.script('E1-main-1', { text: 'Not logged in · Please run /login', cost: 0, isError: true }, { text: 'built\nREINS: done' });
    const run = new Run({ workflow: wf(), engine: h.engine, openSubagent: h.openSubagent, now: h.now });
    await drive(run);
    expect(run.status).toBe('paused');
    expect(run.pauseReason).toMatchObject({ type: 'stop', stepId: 'build' });
    expect(run.pauseReason?.type === 'stop' && run.pauseReason.text).toContain('Not logged in');
    expect(run.snapshot().turnOutputs.build).toBeUndefined();
    expect(run.getEvents().filter((e) => e.type === 'run_finished')).toEqual([]);
    run.resume();
    await drive(run);
    expect(run.status).toBe('done');
    expect(run.getEvents().filter((e) => e.type === 'turn_ended').map((e) => (e.data as { text: string }).text)).toEqual(['Not logged in · Please run /login', 'built\nREINS: done']);
    await run.close();
  });
});
