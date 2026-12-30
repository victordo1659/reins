// A step's `skills:` attribute (W31 D1): the skill text goes into the turn once per session on the main line, every turn for a subagent.
import { describe, it, expect } from 'vitest';
import { Run, type SubagentOpen, type SubagentOpened } from '../src/run.js';
import { FakeEngine } from '../src/fake-engine.js';
import { parseWorkflow, printWorkflow, validate } from '../src/index.js';

const HEAD = '---\nreins: 1\nname: sk\nbudget: { turns: 50, minutes: 5 }\nalways: []\n---\n\n';
const wf = (body: string) => {
  const p = parseWorkflow(HEAD + body);
  expect(p.diagnostics).toEqual([]);
  return p.workflow!;
};
const errors = (body: string) => validate(wf(body)).filter((d) => d.severity === 'error').map((d) => d.message);
const drive = async (run: Run) => { while (run.status === 'running') await run.step(); return run.status; };
const TEXTS: Record<string, string> = { a: 'SKILL-A: use --sep', b: 'SKILL-B: other' };
const skillText = async (n: string) => TEXTS[n];
const HEADER = 'Skills for this step (know-how; follow them where they fit):';
const count = (texts: string[], s: string) => texts.filter((t) => t.includes(s)).length;

describe('skills: on a phase step', () => {
  it('the turn has the skills section with the text, after Always', async () => {
    const eng = new FakeEngine();
    const run = new Run({ workflow: wf('## phase one\nskills: a, b\n> Go.\n'), engine: eng, skillText });
    expect(await drive(run)).toBe('done');
    const t = eng.receivedTexts[0]!;
    expect(t).toContain(`${HEADER}\n\n${TEXTS.a}\n\n${TEXTS.b}`);
    expect(t.indexOf(HEADER)).toBeLessThan(t.indexOf('Go.'));
  });

  it('a step with no skills: has no section', async () => {
    const eng = new FakeEngine();
    await drive(new Run({ workflow: wf('## phase one\n> Go.\n'), engine: eng, skillText }));
    expect(eng.receivedTexts[0]).not.toContain(HEADER);
  });

  it('three turns of a retry loop send the text once', async () => {
    const eng = new FakeEngine();
    let n = 0;
    const run = new Run({
      workflow: wf('## repeat\nuntil: `t` passes\nmax: 5\n\n### run `t`\n\n### phase fix\nskills: a\n> f\n'),
      engine: eng, skillText,
      commandRunner: async () => { n++; return { exitCode: n >= 4 ? 0 : 1, stdout: '', stderr: 'x' }; },
    });
    expect(await drive(run)).toBe('done');
    expect(eng.receivedTexts).toHaveLength(3);
    expect(count(eng.receivedTexts, TEXTS.a!)).toBe(1);
  });

  it('two steps naming the same skill send it once; a new name is sent', async () => {
    const eng = new FakeEngine();
    await drive(new Run({ workflow: wf('## phase one\nskills: a\n> 1\n\n## phase two\nskills: a, b\n> 2\n'), engine: eng, skillText }));
    expect(count(eng.receivedTexts, TEXTS.a!)).toBe(1);
    expect(eng.receivedTexts[1]).not.toContain('SKILL-A');
    expect(eng.receivedTexts[1]).toContain(TEXTS.b!);
  });

  it('a new session (a resumed run) gets the text again', async () => {
    const eng = new FakeEngine();
    const run = new Run({ workflow: wf('## phase one\nskills: a\n> 1\n\n## gate\nuntil: you approve\n\n## phase two\nskills: a\n> 2\n'), engine: eng, skillText });
    await drive(run);
    const again = Run.restore(run.snapshot(), { engine: eng, skillText });
    again.approve();
    await drive(again);
    expect(count(eng.receivedTexts, TEXTS.a!)).toBe(2);
  });

  it('an unknown name gives the one line and the run goes on', async () => {
    const eng = new FakeEngine();
    const run = new Run({ workflow: wf('## phase one\nskills: nope\n> Go.\n'), engine: eng, skillText });
    expect(await drive(run)).toBe('done');
    expect(eng.receivedTexts[0]).toContain('The skill nope is not installed here.');
  });

  it('no skillText option gives the same line', async () => {
    const eng = new FakeEngine();
    await drive(new Run({ workflow: wf('## phase one\nskills: a\n> Go.\n'), engine: eng }));
    expect(eng.receivedTexts[0]).toContain('The skill a is not installed here.');
  });
});

describe("skills: the session's limit", () => {
  it('a step and a subagent step ask for the text with the skillMax of the session it goes to', async () => {
    const sized = (e: FakeEngine, max: number) => async (o: Parameters<FakeEngine['open']>[0]) => Object.assign(await e.open(o), { skillMax: () => max });
    const main = new FakeEngine();
    const sub = new FakeEngine();
    const asked: Array<number | undefined> = [];
    const open = sized(sub, 7000);
    const run = new Run({
      workflow: wf('## phase one\nskills: a\n> 1\n\n## subagent two\nskills: a\n> 2\n'),
      engine: Object.assign(main, { open: sized(new FakeEngine(), 5000) }),
      openSubagent: async (o: SubagentOpen): Promise<SubagentOpened> => ({ session: await open({ policy: o.policy }), model: 'm' }),
      skillText: async (n, _used, max) => { asked.push(max); return TEXTS[n]; },
    });
    expect(await drive(run)).toBe('done');
    expect(asked).toEqual([5000, 7000]);
  });
});

describe('skills: on a subagent step', () => {
  it('every subagent turn gets the text (a fresh session each)', async () => {
    const parent = new FakeEngine();
    const sub = new FakeEngine();
    const openSubagent = async (open: SubagentOpen): Promise<SubagentOpened> => ({ session: await sub.open({ policy: open.policy }), model: 'm' });
    const run = new Run({
      workflow: wf('## subagent one\nskills: a\n> Look.\n\n## subagent two\nskills: a\n> Look again.\n'),
      engine: parent, openSubagent, skillText,
    });
    expect(await drive(run)).toBe('done');
    expect(sub.receivedTexts).toHaveLength(2);
    expect(count(sub.receivedTexts, TEXTS.a!)).toBe(2);
  });
});

describe('skills: attribute', () => {
  it('6 names is a load error, on a phase and on a subagent', () => {
    const six = 'skills: a, b, c, d, e, f\n';
    expect(errors(`## phase one\n${six}> Go.\n`)).toEqual(['skills: takes at most 5 names, not 6 (step "one")']);
    expect(errors(`## subagent one\n${six}> Go.\n`)).toEqual(['skills: takes at most 5 names, not 6 (step "subagent-1")']);
  });

  it('5 names are fine', () => {
    expect(errors('## phase one\nskills: a, b, c, d, e\n> Go.\n')).toEqual([]);
  });

  it('a bad name is a load error', () => {
    expect(errors('## phase one\nskills: Bad_Name\n> Go.\n')).toEqual(['skills: "Bad_Name" is not a skill name (lower case letters, digits and dashes) (step "one")']);
    expect(errors('## subagent one\nskills: a, ../x\n> Go.\n')).toHaveLength(1);
  });

  it('printWorkflow keeps skills: on a round trip', () => {
    const text = HEAD + '## phase one\nskills: a, b\n> Go.\n\n## subagent two\nskills: a\n> Look.\n';
    expect(printWorkflow(wf(text.slice(HEAD.length)))).toBe(text);
  });
});
