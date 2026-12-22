// W54 T1: a bundled mod with `optIn: true` is off until added, and may then cover a bundled mod's tool. Toy mods in a temp bundled
// folder and a temp Reins home; no server, no network.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { installMods, readDisabled, removeMod, type ModEnv } from '../src/mods/actions.js';
import type { Mods, RegisteredTool } from '../src/mods/types.js';
import { tempHome } from './mods-harness.js';

const closers: Array<() => void> = [];
afterEach(() => {
  for (const f of closers.splice(0).reverse()) f();
});

const tool = (id: string, over: Record<string, unknown> = {}) => ({
  reins: 1, id, kind: 'tool', version: '1.0.0', label: id, main: 'index.js', order: 100, provides: { tools: ['computer'] }, ...over,
});
/** A tool mod's code: the tool answers with the mod's name and the home the api gave. */
const code = (says: string) => `export default function activate(api) {
  api.registerTool({ spec: { name: 'computer', description: 'toy', schema: { type: 'object' } }, run: async () => ${JSON.stringify(says)} + ' ' + api.home });
}
`;

interface Toy {
  manifest: Record<string, unknown>;
  code: string;
}
/** `a-opt` sorts before `computer`, so only the load order rule puts it on top. */
const PAIR: Toy[] = [{ manifest: tool('a-opt', { optIn: true }), code: code('opt') }, { manifest: tool('computer'), code: code('plain') }];

async function world(bundled: Toy[] = PAIR, o: { user?: Toy[]; off?: string[]; catalog?: Array<Record<string, unknown>> } = {}) {
  const h = tempHome();
  const put = (root: string, t: Toy) => {
    const dir = path.join(root, String(t.manifest.id));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'mod.json'), JSON.stringify(t.manifest));
    fs.writeFileSync(path.join(dir, 'index.js'), t.code);
  };
  const bundledDir = path.join(h.home, 'bundled');
  const catalogDir = path.join(h.home, 'catalog');
  for (const t of bundled) put(bundledDir, t);
  for (const t of o.user ?? []) put(h.modsDir, t);
  for (const m of o.catalog ?? []) {
    fs.mkdirSync(path.join(catalogDir, String(m.id)), { recursive: true });
    fs.writeFileSync(path.join(catalogDir, String(m.id), 'mod.json'), JSON.stringify(m));
  }
  if (o.off) fs.writeFileSync(path.join(h.home, 'disabled-mods.json'), JSON.stringify(o.off));
  const mods = await startMods({ dir: h.home, env: {}, bundledDir });
  closers.push(() => {
    mods.dispose();
    h.cleanup();
  });
  const env: ModEnv = {
    home: h.home, catalogDir, mods, env: {}, consent: { has: () => true, grant: () => {}, revoke: () => {} },
    send: async () => new Response(''), redact: (t) => t, holdsSecret: () => false,
  };
  return { home: h.home, mods, env };
}

const answer = async (mods: Mods) => {
  const t = mods.registry.get<RegisteredTool>('tool-impl', 'computer');
  return t ? String(await t.run({}, {} as never)) : undefined;
};
const row = (mods: Mods, id: string) => mods.mods.find((m) => m.id === id)!;
const allProblems = (mods: Mods) => mods.problems.concat(mods.mods.flatMap((m) => m.problems));

describe('a bundled mod with optIn', () => {
  it('is off in a new home, and the plain mod answers', async () => {
    const w = await world();
    expect(row(w.mods, 'a-opt').enabled).toBe(false);
    expect(await answer(w.mods)).toBe(`plain ${w.home}`);
    expect(allProblems(w.mods)).toEqual([]);
  });

  it('answers after Add, as the one tool of that name, and the plain mod is back after Remove', async () => {
    const w = await world();
    const added = await installMods(w.env, ['a-opt']);
    expect(added.body).toMatchObject({ ok: true, results: [{ id: 'a-opt', ok: true }] });
    expect([...readDisabled(w.home)]).toEqual(['+a-opt']);
    expect(row(w.mods, 'a-opt').enabled).toBe(true);
    expect(await answer(w.mods)).toBe(`opt ${w.home}`);
    expect(w.mods.registry.ids('tool-impl').filter((n) => n === 'computer')).toEqual(['computer']);
    expect(allProblems(w.mods)).toEqual([]);

    expect((await removeMod(w.env, 'a-opt')).status).toBe(200);
    expect([...readDisabled(w.home)]).toEqual(['a-opt']);
    expect(row(w.mods, 'a-opt').enabled).toBe(false);
    expect(await answer(w.mods)).toBe(`plain ${w.home}`);

    await installMods(w.env, ['a-opt']);
    expect([...readDisabled(w.home)]).toEqual(['+a-opt']);
    expect(await answer(w.mods)).toBe(`opt ${w.home}`);
  });

  it('leaves the plain mod in place when its activate throws, and the row says why', async () => {
    const w = await world([{ manifest: tool('a-opt', { optIn: true }), code: `export default function activate(api) {
  api.registerTool({ spec: { name: 'computer', description: 'toy', schema: {} }, run: async () => 'opt' });
  throw new Error('boom');
}
` }, PAIR[1]!], { off: ['+a-opt'] });
    expect(await answer(w.mods)).toBe(`plain ${w.home}`);
    expect(row(w.mods, 'a-opt').problems).toEqual(['`a-opt`: boom']);
  });

  it('is added when a mod that requires it is added', async () => {
    const wire = {
      manifest: { reins: 1, id: 'opt-wire', kind: 'provider', version: '1.0.0', label: 'Wire', main: 'index.js', optIn: true },
      code: "export default function activate(api) { api.registerProtocol({ id: 'opt-wire', wire: { call() {} } }); }\n",
    };
    const prov = {
      reins: 1, id: 'alpha', kind: 'provider', version: '1.0.0', label: 'Alpha', protocol: 'opt-wire', baseUrl: 'http://localhost:9/v1',
      auth: { style: 'none', keyEnv: [] }, defaultModel: 'm', models: [{ id: 'm', label: 'M' }], price: { input: 0, output: 0 },
    };
    const w = await world([wire], { catalog: [prov] });
    const added = await installMods(w.env, ['alpha']);
    expect(added.body).toMatchObject({ results: [{ id: 'opt-wire', ok: true }, { id: 'alpha', ok: true }] });
    expect([...readDisabled(w.home)]).toEqual(['+opt-wire']);
    expect(row(w.mods, 'opt-wire').enabled).toBe(true);
  });
});

describe('who may say optIn, and who may cover a tool', () => {
  it('refuses a user mod with optIn, whatever the value', async () => {
    for (const optIn of [true, false]) {
      const w = await world([PAIR[1]!], { user: [{ manifest: tool('mine', { optIn }), code: code('mine') }] });
      expect(row(w.mods, 'mine').problems).toEqual(['`mine`: `optIn` is for the mods that ship with Reins. A mod of yours cannot say it; take it out of mod.json.']);
      expect(await answer(w.mods)).toBe(`plain ${w.home}`);
    }
  });

  it('refuses a bundled optIn that is not true, or is also required', async () => {
    const w = await world([{ manifest: tool('a-opt', { optIn: 'yes' }), code: code('opt') }]);
    expect(row(w.mods, 'a-opt').problems).toEqual(['`a-opt`: `optIn` is "yes"; it must be true or left out.']);
    const both = await world([{ manifest: tool('a-opt', { optIn: true, required: true }), code: code('opt') }]);
    expect(row(both.mods, 'a-opt').problems).toEqual(['`a-opt`: `optIn` and `required` cannot both be said: a required mod is always on.']);
  });

  it('a bundled mod without optIn still cannot take a held name', async () => {
    const w = await world([PAIR[1]!, { manifest: tool('other'), code: code('other') }]);
    expect(row(w.mods, 'other').problems).toEqual(['`other`: `other` cannot add the tool `computer`: the mod `computer` already has it.']);
    expect(await answer(w.mods)).toBe(`plain ${w.home}`);
  });
});
