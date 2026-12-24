import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseWorkflow } from '../src/format/parse.js';
import { printWorkflow } from '../src/format/print.js';
import type { Workflow, Step, Cond } from '../src/model.js';

describe('Task 1.4: Parser and Printer', () => {
  const examplesDir = path.resolve(__dirname, '../../../examples');
  const exampleFiles = [
    'upload-retry.reins.md',
    'bug-fix.reins.md',
    'tdd-loop.reins.md',
    'safe-refactor.reins.md',
    'blocks/review-pass.reins.md',
  ];

  it('parses each example with 0 diagnostics and round-trips byte-for-byte', () => {
    for (const relPath of exampleFiles) {
      const fullPath = path.join(examplesDir, relPath);
      const content = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
      const { workflow, diagnostics } = parseWorkflow(content);

      expect(diagnostics, `Diagnostics in ${relPath}: ${JSON.stringify(diagnostics)}`).toEqual([]);
      expect(workflow).toBeDefined();

      const printed = printWorkflow(workflow!);
      expect(printed, `Mismatch in ${relPath}`).toBe(content);
    }
  });

  it('always rules round-trip, quoted only when needed', () => {
    const RULES = ['Keep tests green', "don't touch prod", 'Never: touch prod', '#x', '~', '1e3', 'true', '[wip] fix', '*x', '- x', ': x', 'a #b', '@x', '`npm test` must pass', ',x'];
    const w = parseWorkflow('---\nreins: 1\nname: t\nbudget: { turns: 1, minutes: 1 }\nalways: []\n---\n').workflow!;
    const text = printWorkflow({ ...w, always: RULES });
    expect(text).toContain('\n  - Keep tests green\n');
    expect(text).toContain('\n  - "Never: touch prod"\n');
    const back = parseWorkflow(text);
    expect(back.diagnostics).toEqual([]);
    expect(back.workflow!.always).toEqual(RULES);
  });

  it('handles \\r\\n input and prints with \\n', () => {
    const fullPath = path.join(examplesDir, 'upload-retry.reins.md');
    const content = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
    const crlfContent = content.replace(/\n/g, '\r\n');

    const { workflow, diagnostics } = parseWorkflow(crlfContent);
    expect(diagnostics).toEqual([]);
    expect(workflow).toBeDefined();

    const printed = printWorkflow(workflow!);
    expect(printed).toBe(content);
    expect(printed.includes('\r')).toBe(false);
  });

  it('parses nesting three levels deep', () => {
    const text = `---
reins: 1
name: nesting-test
budget: { turns: 10, minutes: 10 }
always: []
---

## repeat
until: tests pass
max: 3

### if diff > 100 lines

#### phase inner
> Inner step text.
`;
    const { workflow, diagnostics } = parseWorkflow(text);
    expect(diagnostics).toEqual([]);
    expect(workflow?.steps.length).toBe(1);
    const repeatStep = workflow!.steps[0]!;
    expect(repeatStep.kids?.length).toBe(1);
    const ifStep = repeatStep.kids![0]!;
    expect(ifStep.kids?.length).toBe(1);
    const innerStep = ifStep.kids![0]!;
    expect(innerStep.kind).toBe('phase');
    expect(innerStep.title).toBe('inner');
    expect(innerStep.prompt).toBe('Inner step text.');
  });

  it('correctly splits kids and else branches', () => {
    const text = `---
reins: 1
name: else-test
budget: { turns: 10, minutes: 10 }
always: []
---

## if tests pass

### phase then-step
> Do then.

### else

### phase else-step
> Do else.
`;
    const { workflow, diagnostics } = parseWorkflow(text);
    expect(diagnostics).toEqual([]);
    const ifStep = workflow!.steps[0]!;
    expect(ifStep.kids?.length).toBe(1);
    expect(ifStep.kids![0]!.title).toBe('then-step');
    expect(ifStep.else?.length).toBe(1);
    expect(ifStep.else![0]!.title).toBe('else-step');
  });

  it('returns diagnostic for unknown key at its line', () => {
    const text = `---
reins: 1
name: typo-test
budget: { turns: 10, minutes: 10 }
always: []
---

## phase plan
gaurd: src/**
> Plan.
`;
    const { diagnostics } = parseWorkflow(text);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0]!.message).toContain('gaurd');
    expect(diagnostics[0]!.pos.line).toBe(9);
  });

  it('property test: 200 random trees satisfy parse(print(t)) deep equals t', () => {
    // Seeded pseudo-random number generator (mulberry32)
    function mulberry32(seed: number) {
      return function () {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    const rand = mulberry32(42);
    function randInt(min: number, max: number) {
      return Math.floor(rand() * (max - min + 1)) + min;
    }
    function pick<T>(arr: readonly T[]): T {
      return arr[randInt(0, arr.length - 1)]!;
    }

    function generateRandomCond(depth = 0): Cond {
      if (depth > 1 || rand() < 0.7) {
        const atomTypes = [
          () => ({ t: 'approve' as const }),
          () => ({ t: 'tests' as const }),
          () => ({ t: 'cmd' as const, cmd: `npm test ${randInt(1, 10)}` }),
          () => ({ t: 'diff' as const, n: randInt(10, 500) }),
          () => ({ t: 'touches' as const, glob: `src/mod${randInt(1, 5)}/**` }),
          () => ({ t: 'attempts' as const, n: randInt(1, 5) }),
          () => ({ t: 'same' as const }),
          () => ({ t: 'drift' as const }),
          () => ({ t: 'done' as const }),
        ];
        return pick(atomTypes)();
      }
      if (rand() < 0.5) {
        return { t: 'not', a: generateRandomCond(depth + 1) };
      }
      return {
        t: rand() < 0.5 ? 'and' : 'or',
        a: generateRandomCond(depth + 1),
        b: generateRandomCond(depth + 1),
      };
    }

    let stepCounter = 0;
    function generateRandomStep(depth = 0): Step {
      const id = `s${++stepCounter}`;
      const kinds = ['phase', 'say', 'run', 'gate'] as const;
      const kind = depth < 2 && rand() < 0.3 ? (rand() < 0.5 ? 'repeat' : 'if') : pick(kinds);

      const step: Step = {
        id,
        kind,
        attrs: {},
        cards: [],
        links: [],
      };

      if (kind === 'phase') {
        step.title = `step-${id}`;
        step.prompt = `Prompt for ${id}`;
        if (rand() < 0.3) {
          step.cards.push({ kind: 'guard', text: `src/guard${randInt(1, 3)}/**` });
        }
      } else if (kind === 'say') {
        step.prompt = `Say something for ${id}`;
      } else if (kind === 'run') {
        step.attrs.cmd = `npm test ${randInt(1, 5)}`;
      } else if (kind === 'gate') {
        step.cond = generateRandomCond();
      } else if (kind === 'repeat') {
        step.cond = generateRandomCond();
        step.attrs.max = `${randInt(1, 5)}`;
        const numKids = randInt(1, 2);
        step.kids = [];
        for (let i = 0; i < numKids; i++) {
          step.kids.push(generateRandomStep(depth + 1));
        }
      } else if (kind === 'if') {
        step.cond = generateRandomCond();
        const numKids = randInt(1, 2);
        step.kids = [];
        for (let i = 0; i < numKids; i++) {
          step.kids.push(generateRandomStep(depth + 1));
        }
        if (rand() < 0.5) {
          step.else = [generateRandomStep(depth + 1)];
        }
      }

      return step;
    }

    for (let i = 0; i < 200; i++) {
      stepCounter = 0;
      const numSteps = randInt(1, 4);
      const steps: Step[] = [];
      for (let s = 0; s < numSteps; s++) {
        steps.push(generateRandomStep(0));
      }

      const original: Workflow = {
        version: 1,
        name: `test-wf-${i}`,
        task: `task description ${i}`,
        budget: { turns: randInt(10, 100), minutes: randInt(5, 60) },
        always: [`Always rule ${i}`],
        steps,
        autos: [],
      };

      const printed = printWorkflow(original);
      const parsed = parseWorkflow(printed);

      expect(parsed.diagnostics, `Errors at iteration ${i}`).toEqual([]);
      expect(parsed.workflow).toBeDefined();

      // Normalize any optional pos fields before comparison
      function cleanPos(obj: any): any {
        if (!obj || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(cleanPos);
        const copy: any = {};
        for (const [k, v] of Object.entries(obj)) {
          if (k === 'pos') continue;
          copy[k] = cleanPos(v);
        }
        return copy;
      }

      expect(cleanPos(parsed.workflow)).toEqual(cleanPos(original));
    }
  });
});

describe('budget line', () => {
  const head = (budget: string) => `---\nreins: 1\nname: t\n${budget}\nalways: []\n---\n`;
  const base = parseWorkflow(head('budget: { turns: 1, minutes: 1 }')).workflow!;
  it('prints usd with two decimals and reads it back', () => {
    const w: Workflow = { ...base, budget: { turns: 10, minutes: 30, usd: 2.5 } };
    const text = printWorkflow(w);
    expect(text).toContain('budget: { turns: 10, minutes: 30, usd: 2.50 }\n');
    expect(parseWorkflow(text).workflow!.budget).toEqual({ turns: 10, minutes: 30, usd: 2.5 });
  });
  it('prints a limit that two decimals would change as it is, and it reads back unchanged', () => {
    for (const [usd, printed] of [[0.0001, '0.0001'], [0.005, '0.005'], [1e21, '1e+21'], [12, '12.00']] as const) {
      const text = printWorkflow({ ...base, budget: { turns: 10, minutes: 30, usd } });
      expect(text).toContain(`usd: ${printed} }\n`);
      expect(parseWorkflow(text).workflow!.budget.usd).toBe(usd);
    }
  });
  it('prints no usd, and parses no usd key, without one', () => {
    const text = printWorkflow({ ...base, budget: { turns: 10, minutes: 30 } });
    expect(text).toContain('budget: { turns: 10, minutes: 30 }\n');
    expect(text).not.toContain('usd');
    expect('usd' in parseWorkflow(text).workflow!.budget).toBe(false);
  });
  it('a budget value that is not a number is an error at its line, and gives no playbook to run or to edit', () => {
    for (const [budget, word, line] of [
      ['budget: { turns: 10, minutes: 10, usd: $5 }', '$5', 4],
      ['budget: { turns: 20 turns, minutes: 10 }', '20 turns', 4],
      ['budget:\n  turns: 10\n  minutes: ten', 'ten', 6],
      ['budget: { turns: -1 }', '-1', 4],
      ['budget: { usd: "" }', 'usd', 4],
      ['budget: { usd: .nan }', 'usd', 4],
      ['budget: 10 turns', '10 turns', 4],
    ] as const) {
      const r = parseWorkflow(head(budget));
      expect(r.workflow, budget).toBeUndefined();
      expect(r.diagnostics, budget).toHaveLength(1);
      expect(r.diagnostics[0]).toMatchObject({ severity: 'error', pos: { line } });
      expect(r.diagnostics[0]!.message).toContain(word);
    }
  });
  it('a number in quotes still counts, and an empty value is no limit', () => {
    expect(parseWorkflow(head('budget: { turns: "10", minutes: 0.5, usd: }'))).toMatchObject({ diagnostics: [], workflow: { budget: { turns: 10, minutes: 0.5 } } });
    expect('usd' in parseWorkflow(head('budget: { turns: 1, usd: }')).workflow!.budget).toBe(false);
  });
});

describe('always rules as people write them', () => {
  const read = (always: string) => parseWorkflow(`---\nreins: 1\nname: t\n${always}\n---\n\n## phase a\n> Go.\n`);
  it('keeps a rule with a plain meaning, and it survives a print', () => {
    for (const [src, rules] of [
      ['always: Never touch prod', ['Never touch prod']],
      ['always:\n  - Never: touch prod', ['Never: touch prod']],
      ['always:\n  - Never: touch prod   # the live one\n  - Two', ['Never: touch prod', 'Two']],
      ['always:\n  - Never: touch prod\n      or staging\n  - Two', ['Never: touch prod or staging', 'Two']],
      ['always:\n  Never: touch prod', ['Never: touch prod']],
      ['always:\n  - Check these:\n  - Two', ['Check these:', 'Two']],
      ['always:\n  - 1.50\n  - true\n  -\n  - Two', ['1.50', 'true', 'Two']],
      ['always: 5', ['5']],
      ['always:', []],
      ['always: []', []],
    ] as const) {
      const r = read(src);
      expect(r.diagnostics, src).toEqual([]);
      expect(r.workflow!.always, src).toEqual(rules);
      expect(parseWorkflow(printWorkflow(r.workflow!)).workflow!.always, src).toEqual(rules);
    }
  });
  it('says so at the line when a rule is not one text, and gives no playbook that would lose it', () => {
    for (const [src, line] of [
      ['always:\n  - One\n  - never: a\n    ever: b', 6],
      ['always:\n  - [a, b]', 5],
      ['always:\n  - {task} must pass: x', 5],
      ['always:\n  never: a\n  ever: b', 5],
    ] as const) {
      const r = read(src);
      expect(r.workflow, src).toBeUndefined();
      expect(r.diagnostics.map((d) => d.severity), src).toEqual(['error']);
      if (!r.diagnostics[0]!.message.startsWith('Invalid YAML')) expect(r.diagnostics[0]!.pos.line, src).toBe(line);
    }
  });
});

describe('any text survives a print', () => {
  const ODD = [
    'plain words', 'Fix: login', "vitest run -t 'cart: total'", 'say "hi"', '"quoted"', "'single'", 'it\'s', 'a # b', '#1 bug', 'a#b', 'http://x.y/z?a=b#c',
    '@reins/core', '`npm test` is red', '!important', '!!!', '%done', '- fix it', '* x', '*x', '&x', '? x', ': x', 'x:', '| x', '> x', '|', '>', '[a, b]', '{task}', ',x',
    '---', '...', '~', 'null', 'true', 'no', '123', '1.50', '0x10', '1e3', '2026-01-02', ' lead', 'trail ', 'tab\tinside', '\ttab', 'C:\\temp\\new', '\\', '\\n',
    'two\nlines', 'two\n\nparas', 'ends\n', '\nstarts', 'a\n---\nb', 'a\r\nb', 'Überprüfe: größe', '修复: 登录', 'שלום: עולם', 'مرحبا # x', '🚀 ship: it', 'e\u0301', '\u00a0nbsp\u00a0', '\u2028sep', '\u0085nel', '\ufeffbom', '\u0007bell', '\ud800lone', 'x'.repeat(300) + ': ' + 'word '.repeat(60),
  ];
  const base = parseWorkflow('---\nreins: 1\nname: t\nbudget: { turns: 1, minutes: 1 }\nalways: []\n---\n\n## phase a\n> Go.\n').workflow!;
  it('name, task, test and always', () => {
    for (const s of ODD) {
      const r = parseWorkflow(printWorkflow({ ...base, name: s, task: s, test: s, always: [s, 'last'] }));
      expect(r.diagnostics, JSON.stringify(s)).toEqual([]);
      expect(r.workflow, JSON.stringify(s)).toMatchObject({ name: s, task: s, test: s, always: [s, 'last'], steps: [{ id: 'a', prompt: 'Go.' }] });
    }
  });
  it('the name of a block file', () => {
    for (const s of ODD) expect(parseWorkflow(printWorkflow({ ...base, name: s, block: s })).workflow, JSON.stringify(s)).toMatchObject({ name: s, block: s });
  });
  it('a file a person wrote with quotes or a two-line task', () => {
    const src = '---\nreins: 1\nname: "Fix: login"\ntask: |\n  First line\n  Second: line\ntest: "vitest run -t \'cart: total\'"\nalways: []\n---\n\n## phase a\n> Go.\n';
    const one = parseWorkflow(src).workflow!;
    const two = parseWorkflow(printWorkflow(one));
    expect(two.diagnostics).toEqual([]);
    expect(two.workflow).toMatchObject({ name: 'Fix: login', task: 'First line\nSecond: line\n', test: "vitest run -t 'cart: total'" });
  });
  it('plain values stay unquoted', () => {
    const text = printWorkflow({ ...base, name: 'fix-login', task: 'Fix the login', test: 'npm test -- --run' });
    expect(text).toContain('\nname: fix-login\ntask: Fix the login\ntest: npm test -- --run\n');
  });
});

describe('a line that is not part of anything', () => {
  const read = (body: string) => parseWorkflow(`---\nreins: 1\nname: t\nalways: []\n---\n\n${body}`);
  it('a prompt line without its > is named, at its line', () => {
    for (const lost of ['make sure tests pass.', '  > indented', '修复登录']) {
      const r = read(`## phase build\n> Build the page and\n${lost}\n`);
      expect(r.workflow!.steps[0]!.prompt).toBe('Build the page and');
      expect(r.diagnostics, lost).toMatchObject([{ severity: 'warning', pos: { line: 9 } }]);
      expect(r.diagnostics[0]!.message).toContain(lost.trim());
    }
  });
  it('a comment, a rule and a blank line say nothing', () => {
    expect(read('## phase build\n> Build.\n\n<!-- later -->\n---\n   \n').diagnostics).toEqual([]);
  });
});