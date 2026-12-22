// W33 J2: an item that ends wakes its chat, once, only when the chat is idle, never as a steer. A server on the real loop and the fake Messages server; real short commands.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { shellToolName } from '../src/loop/tools.js';
import { askedQuestion, bootLoop, cleanup, tmpDir } from './http-helpers.js';
import { until } from './helpers.js';

const win = process.platform === 'win32';
const SHELL = shellToolName(process.platform);
vi.setConfig({ testTimeout: 60_000 });

let flags = '';
let script = '';
beforeEach(() => {
  flags = tmpDir();
  script = path.join(flags, 'wait.mjs');
  // wait.mjs FLAG: lives until the file FLAG exists, then prints and exits 0.
  fs.writeFileSync(script, `import fs from 'node:fs';
console.log('waiting');
setInterval(() => { if (fs.existsSync(process.argv[2])) { console.log('finished ' + process.argv[2].split(/[\\\\/]/).pop()); process.exit(0); } }, 50);`);
});
afterEach(async () => { await cleanup(); });

const flag = (n: number) => path.join(flags, `f${n}`);
const end = (n: number) => fs.writeFileSync(flag(n), 'x');
const bg = (n: number) => ({ name: SHELL, input: { command: `${win ? '& ' : ''}'${process.execPath}' '${script}' '${flag(n)}'`, background: true } });
const wakes = (w: Awaited<ReturnType<typeof bootLoop>>, id: string) => w.rows(id, 'message').filter((r) => (r.data as { by?: string }).by === 'reins');
const text = (r: { data: unknown }) => String((r.data as { text?: string }).text);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const START = () => ({ tools: [bg(1)], text: 'started' });

async function boot(turns: Parameters<typeof bootLoop>[0], auto = true) {
  const w = await bootLoop(turns);
  w.store.putSetting('autoApprove', auto);
  const id = await w.session();
  return { w, id };
}

describe('the wake', () => {
  it('an item that ends while the chat is idle starts a turn whose message starts with the job line', async () => {
    const { w, id } = await boot([START(), { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    end(1);
    await until(() => wakes(w, id).length === 1);
    expect(text(wakes(w, id)[0]!)).toMatch(/^\[Reins: background job b1 ended: exit 0 after \d+s\. /);
    expect(text(wakes(w, id)[0]!)).toContain('finished f1');
    expect(text(wakes(w, id)[0]!)).toContain('Full output: ');
    await w.settled(id, 2);
    expect(wakes(w, id)).toHaveLength(1);
  });

  it('one that ends while the chat is busy is sent when the turn ends, once', async () => {
    const { w, id } = await boot([START(), { text: 'SECOND', hangMs: 1500 }, { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    await w.say(id, 'again');
    await sleep(300);
    end(1);
    await sleep(700);
    expect(wakes(w, id)).toHaveLength(0);   // still in the second turn
    await until(() => wakes(w, id).length === 1);
    await w.settled(id, 3);
    expect(wakes(w, id)).toHaveLength(1);
    expect(wakes(w, id)[0]!.seq).toBeGreaterThan(w.rows(id, 'turn_ended')[1]!.seq);   // after the second turn ended
  });

  it('busy, then Stop: the wake arrives once and no cards_unsent row holds it', async () => {
    const { w, id } = await boot([START(), { text: 'SECOND', hangMs: 4000 }, { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    await w.say(id, 'again');
    await sleep(300);
    end(1);
    await until(() => w.rows(id, 'bg_ended').length === 1);   // it ended while the second turn is still waiting on the model
    await w.card(id, '', 'stop');
    await until(() => wakes(w, id).length === 1);
    await sleep(300);
    expect(wakes(w, id)).toHaveLength(1);
    expect(w.rows(id, 'cards_unsent')).toHaveLength(0);
    expect(w.rows(id, 'card_queued').filter((r) => text(r).startsWith('[Reins:'))).toHaveLength(0);
  });

  it('two items pending together make one message with the batch line', async () => {
    // The two items end on their own clocks (a poll, a drain), so the busy turn is held until both rows are in, then stopped: no fixed time can fall between them.
    const { w, id } = await boot([{ tools: [bg(1), bg(2)], text: 'started' }, { text: 'SECOND', hangMs: 60_000 }, { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    await w.say(id, 'again');
    await sleep(300);
    end(1);
    end(2);
    await until(() => w.rows(id, 'bg_ended').length === 2);
    expect(wakes(w, id)).toHaveLength(0);
    await w.card(id, '', 'stop');
    await until(() => wakes(w, id).length >= 1);
    await w.settled(id, 3);
    expect(wakes(w, id)).toHaveLength(1);
    expect(text(wakes(w, id)[0]!)).toMatch(/^\[Reins: 2 background jobs ended\. Give one answer that covers both\.\]/);
    expect(text(wakes(w, id)[0]!)).toContain('background job b1 ended');
    expect(text(wakes(w, id)[0]!)).toContain('background job b2 ended');
  });

  // W56 B5: an item that ends during a turn's tool round reaches that turn, so no second turn and no sleeping to wait for it.
  for (const n of [1, 2]) {
    it(`${n} item(s) that end during a tool round reach the running turn, with no wake after it`, async () => {
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      // end.mjs FLAG...: makes the flags, then stays, so the items have ended before this call returns.
      const ender = path.join(flags, 'end.mjs');
      fs.writeFileSync(ender, `import fs from 'node:fs';
for (const f of process.argv.slice(2)) fs.writeFileSync(f, 'x');
setTimeout(() => {}, 1500);`);
      const command = `${win ? '& ' : ''}'${process.execPath}' '${ender}' ${ids.map((i) => `'${flag(i)}'`).join(' ')}`;
      const { w, id } = await boot([{ tools: ids.map(bg), text: 'started' }, { tools: [{ name: SHELL, input: { command } }], text: 'DONE' }, { text: 'WOKE' }]);
      await w.say(id, 'go');
      await w.settled(id, 1, 40_000);
      await w.say(id, 'again');
      await w.settled(id, 2, 40_000);   // a shell start plus 1.5 s of its own: past the default 10 s on a loaded machine
      const sent = JSON.stringify(w.fake.requests.filter((r) => r.path.endsWith('/v1/messages'))[n + 2]);   // a reply per tool call: turn 1 took n + 1, this is the one after turn 2's command
      expect(sent).toContain(n === 1 ? '[Reins: background job b1 ended' : '[Reins: 2 background jobs ended.');
      for (const i of ids) expect(sent).toContain(`finished f${i}`);
      await sleep(1000);
      expect(wakes(w, id)).toHaveLength(0);
      // Named in the order they ended, so either of two may come first.
      const words = n === 1 ? /^Background b1 ended\. Its result went to the agent in this turn\.$/ : /^Background (b1, b2|b2, b1) ended\. Their results went to the agent in this turn\.$/;
      expect(w.rows(id, 'note').map(text).filter((t) => t.includes('to the agent in this turn'))).toEqual([expect.stringMatching(words)]);
    });
  }

  it('bg.wake false logs a note and starts nothing', async () => {
    const { w, id } = await boot([START(), { text: 'WOKE' }]);
    w.store.putSetting('bg.wake', false);
    await w.say(id, 'go');
    await w.settled(id, 1);
    end(1);
    await until(() => w.rows(id, 'note').some((r) => text(r).includes('bg.wake')));
    await sleep(500);
    expect(wakes(w, id)).toHaveLength(0);
    expect(w.rows(id, 'turn_ended')).toHaveLength(1);
  });

  it('closing the chat stops its shell item, with no wake, and the chat stays closed', async () => {
    const { w, id } = await boot([START(), { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    expect((await w.post(id, 'close')).status).toBe(200);
    await until(() => w.rows(id, 'bg_ended').length === 1);   // stopped by the close, not by its own exit
    end(1);
    await sleep(500);
    expect(wakes(w, id)).toHaveLength(0);
    expect(w.rows(id, 'bg_ended')).toHaveLength(1);
    expect(w.rows(id, 'note').some((r) => text(r).includes('was stopped'))).toBe(false);
    expect(w.rows(id, 'status').at(-1)!.data).toMatchObject({ status: 'closed' });
  });

  it('a Stop from the route gives a note and no wake', async () => {
    const { w, id } = await boot([START(), { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    expect((await w.api('POST', '/api/background/b1/stop')).status).toBe(200);
    await until(() => w.rows(id, 'note').some((r) => text(r).includes('was stopped')));
    await sleep(500);
    expect(wakes(w, id)).toHaveLength(0);
    expect(w.rows(id, 'bg_ended')).toHaveLength(1);
  });

  it('reins_background stop gives no wake', async () => {
    const stop = { tools: [{ name: 'reins_call', input: { id: 'tool:reins_background', input: { action: 'stop', id: 'b1' } } }], text: 'stopped it' };
    const { w, id } = await boot([START(), stop, { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    await w.say(id, 'stop it');
    await w.settled(id, 2);
    await sleep(500);
    expect(w.rows(id, 'bg_ended')).toHaveLength(1);
    expect(wakes(w, id)).toHaveLength(0);
  });

  it('items stopped at server close give no wake and nothing throws', async () => {
    const { w, id } = await boot([START(), { text: 'WOKE' }]);
    await w.say(id, 'go');
    await w.settled(id, 1);
    await w.srv.close();
    expect(w.rows(id, 'bg_ended').map((r) => r.data)).toEqual([expect.objectContaining({ bg: 'b1', why: 'Reins closed' })]);
    expect(wakes(w, id)).toHaveLength(0);
  });

  it('with auto-approve off, a shell call in the wake turn makes a card', async () => {
    const { w, id } = await boot([START(), { tools: [{ name: SHELL, input: { command: 'echo hi' } }], text: 'WOKE' }], false);
    await w.say(id, 'go');
    const first = await askedQuestion(w.store, id, 'tool');
    await w.answer(id, first.id, 'y');
    await w.settled(id, 1);
    end(1);
    await until(() => wakes(w, id).length === 1);
    const second = await askedQuestion(w.store, id, 'tool');
    expect(second.id).not.toBe(first.id);
    await w.answer(id, second.id, 'n');
    await w.settled(id, 2);
  });
});
