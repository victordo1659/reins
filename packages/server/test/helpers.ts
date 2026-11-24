import type { FakeReply } from './fake-provider.js';

/** The id of the test provider `bootLoop` installs: a user mod on the Messages wire, pointed at the fake server. */
export const FAKE_PROVIDER = 'fake';

/** One user turn for the fake Messages server behind the real loop. */
export interface LoopTurn {
  /** The final text (default 'ONE'). */
  text?: string;
  /** A thinking block before the first reply. */
  think?: string;
  /** One model call per tool, in order, then the text. */
  tools?: Array<{ name: string; input: Record<string, unknown> }>;
  /** Every reply of this turn waits for a user text containing this. */
  on?: string;
  /** The first byte waits this long (Stop tests). */
  hangMs?: number;
  /** A pause before each SSE frame. */
  delayMs?: number;
  usage?: Record<string, unknown>;
}

/** The replies the fake queues for a turn: one per tool, then the text. */
export function repliesOf(t: LoopTurn): FakeReply[] {
  const base = { ...(t.on ? { on: t.on } : {}), ...(t.delayMs ? { delayMs: t.delayMs } : {}) };
  const replies: FakeReply[] = (t.tools ?? []).map((c, i) => ({ ...base, toolCalls: [{ id: `toolu_${i}`, name: c.name, args: JSON.stringify(c.input) }] }));
  replies.push({ ...base, text: t.text ?? 'ONE', ...(t.usage ? { usage: t.usage } : {}) });
  if (t.think) replies[0] = { ...replies[0]!, thinking: { text: t.think, signature: 'sig' } };
  if (t.hangMs) replies[0] = { ...replies[0]!, hangMs: t.hangMs };
  return replies;
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function until(pred: () => boolean, ms = 10_000) {
  const t = Date.now();
  while (!pred()) {
    if (Date.now() - t > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}
