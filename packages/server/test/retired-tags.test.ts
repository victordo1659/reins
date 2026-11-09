// W3 R1: the chat's tag builder refuses a retired kind with its words; a live one still builds.
import { afterEach, describe, expect, it } from 'vitest';
import { startMods } from '../src/engines.js';
import { retiredKinds } from '../src/mods/retired.js';
import { taggedWorkflow } from '../src/tags.js';
import { tempHome } from './mods-harness.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const c of cleanups.splice(0).reverse()) c(); });

async function start() {
  const h = tempHome();
  const mods = await startMods({ dir: h.home, env: {} });
  cleanups.push(() => { mods.dispose(); h.cleanup(); });
}

describe('retired tags', () => {
  it('#recall is refused with the retired words', async () => {
    await start();
    const r = taggedWorkflow('hello', [{ tag: 'recall' }]);
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe(`unknown tag "recall": ${retiredKinds.recall}`);
  });

  it('#gate still builds', async () => {
    await start();
    expect(taggedWorkflow('hello', [{ tag: 'gate' }]).ok).toBe(true);
  });
});