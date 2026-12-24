// The real Knowl: calls for one project that overlap. Knowl keeps one database client per project and closes it when a call ends, also under a call still running.
// Before `oneAtATime`, 7 of the 8 saves here answered "The client is closed" and were lost.
import path from 'node:path';
import fs from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { memoryHost } from '../src/memory.js';
import { knowlBackend } from '../src/mods/memory-knowl/index.js';
import { knowlWorld } from './knowl-env.js';

let world: ReturnType<typeof knowlWorld>;
let be: ReturnType<typeof knowlBackend>;
let cwd: string;
const sig = () => new AbortController().signal;

beforeAll(async () => {
  world = knowlWorld();
  const home = path.join(world.root, 'reins-home');
  fs.mkdirSync(home);
  cwd = world.repo('app');
  be = knowlBackend(memoryHost({ home, helperEnv: () => world.env }));
  let h = await be.start({ cwd }, sig());
  for (let i = 0; i < 6 && h.state !== 'ready'; i++) { await new Promise((r) => setTimeout(r, 6000)); if (i > 1) await be.act('restart', { cwd }); h = await be.start({ cwd }, sig()); }
  expect(h.state, h.words).toBe('ready');
}, 400_000);
afterAll(async () => { await be?.stopAll(); world?.cleanup(); }, 60_000);

it('saves and reads that start while others still run all work', { timeout: 200_000 }, async () => {
  const words = ['boats', 'walls', 'trains', 'apples', 'clocks', 'rivers', 'lamps', 'gloves'];
  const later = async (ms: number, name: string, input: unknown) => { await new Promise((r) => setTimeout(r, ms)); return be.callTool!({ cwd }, name, input, sig()); };
  const answers = await Promise.all(words.flatMap((w, i) => [
    later(i * 60, 'knowl_store', { category: 'fact', title: `About ${w}`, content: `This project counts its ${w} by hand every spring.`, source: 'test', provenance: 'observed' }),
    later(i * 60 + 25, 'knowl_query', { query: w }),
  ]));
  expect(answers.filter((a) => /closed|^Error/i.test(a))).toEqual([]);
  expect(answers.filter((a) => a.startsWith('Successfully stored'))).toHaveLength(words.length);
});
