// W34 K0b2 (spec D6): a foreground helper obeys the files of background helpers, and a call that lists them is refused before it starts.
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTool, type EngineSession, type OpenOptions } from '@reins/core';
import { openSession, type MakeEngine, type SessionDeps } from '../src/session.js';
import { openStore } from '../src/store.js';
import { until } from './helpers.js';
import { usePack } from './pack-helper.js';

usePack();

const tmps: string[] = [];
const tmp = () => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reins-ho-'))); tmps.push(d); return d; };
afterEach(() => { for (const d of tmps.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const textOf = (a: string | { text: string }) => (typeof a === 'string' ? a : a.text);

/** The helpers' turns wait at `gate` when their prompt holds HOLD; the parent's turn runs what a test put in `inTurn`. */
async function setup() {
  const store = openStore(':memory:');
  const cwd = tmp();
  const home = tmp();
  const made: Array<Parameters<MakeEngine>[0]> = [];
  const opens: OpenOptions[] = [];
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  const inTurn: Array<() => Promise<void>> = [];
  const makeEngine: MakeEngine = (e) => {
    const k = made.push(e) - 1;
    return {
      id: 'fake',
      probe: async () => ({ installed: true, loggedIn: true, capabilities: { midTurnSteer: 'hook', preToolDeny: true, resume: true }, problems: [] }),
      open: async (opts) => {
        opens.push(opts);
        const s: EngineSession = {
          sessionId: `e${k}`, compact: async () => ({ text: '', events: [] }), interrupt: async () => {}, events: { async *[Symbol.asyncIterator]() {} }, close: async () => {},
          turn: async (t) => {
            if (k === 0) { await inTurn.shift()?.(); return { text: 'ok', events: [] }; }
            if (String(t).includes('HOLD')) await gate;
            return { text: `done ${k}`, events: [], cost: 0.01 };
          },
        };
        return s;
      },
    };
  };
  const bg = new Map<string, { id: string; state: string; log: string }>();
  const background = {
    forChat: () => ({
      list: () => [...bg.values()],
      start: () => { const item = { id: `bg${bg.size + 1}`, state: 'running', log: path.join(home, 'bg.log') }; bg.set(item.id, item); return item; },
      note: () => {}, stop: () => {},
    }),
    end: (id: string) => { bg.delete(id); },
  };
  const deps = {
    store, makeEngine, dir: home, env: () => ({ ...process.env }), priced: () => true, background,
    agentTools: {
      repoOf: async (c: string) => c, preview: async () => ({ status: 200, body: {} }), start: async () => ({ status: 200, body: {} }),
      stopRun: () => {}, openRunOn: () => undefined, phase: () => undefined, guidance: () => undefined,
      templates: () => [], templateText: () => ({ error: 'none' }), workflows: () => [], writeWorkflow: () => ({ status: 200, body: {} }),
      skills: () => [], mcpLabels: () => [], blocks: () => [],
    },
  } as unknown as SessionDeps;
  const row = store.createSession({ id: 's1', cwd, engine: 'claude-sub' });
  store.putSetting('autoApprove', true);
  const s = openSession(deps, row, true);
  const message = async (f: () => Promise<void>) => { inTurn.push(f); expect(s.message('go')).toEqual({ ok: true }); await s.idle(); };
  const helpers = async (input: unknown): Promise<string> => {
    await made[0]!.onApprove({ tool: 'reins_helpers', input, agent: 'reins_helpers' });
    return textOf(await opens[0]!.onAgentTool!('reins_helpers', input));
  };
  return { cwd, opens, message, helpers, open };
}

const task = (name: string, files?: string[]) => ({ name, prompt: `HOLD ${name}`, ...(files ? { files } : {}) });

describe('helpers and the files of a background set', () => {
  it('a call that lists a file a background helper owns is refused before any helper starts', async () => {
    const w = await setup();
    let said = '';
    await w.message(async () => {
      expect(await w.helpers({ tasks: [task('cat', ['a.ts']), task('sort', ['b.ts'])], background: true })).toContain('in the background');
      await until(() => w.opens.length === 3);
      said = await w.helpers({ tasks: [task('again', ['a.ts']), task('other', ['c.ts'])] });
      expect(w.opens).toHaveLength(3);   // no helper engine opened
      w.open();
    });
    expect(said).toBe('Not started: a.ts belong to background helper cat until it ends.');
  });

  it('a foreground helper that started first is stopped from a file a background set takes: "Helper X owns"', async () => {
    const w = await setup();
    let said: string | null = '';
    await w.message(async () => {
      const fg = w.helpers({ tasks: [task('fgone', ['a.ts']), task('fgtwo', ['z.ts'])] });
      await until(() => w.opens.length === 3);
      await w.helpers({ tasks: [task('cat', ['a.ts']), task('sort', ['b.ts'])], background: true });
      said = checkTool(w.opens[1]!.policy(), 'Write', { file_path: 'a.ts' }, w.cwd);
      w.open();
      await fg;
    });
    expect(said).toBe('Helper cat owns a.ts until it ends.');
  });
});
