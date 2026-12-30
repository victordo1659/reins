// A finished scheduled run in Discord: `discord:<channel or thread id>` in a job's deliveries. It posts through the bridge, by the rules of the agent's own
// tools (tools.ts): only linked channels and threads under them, no pings, keys hidden, long text split.
import type { DeliveryFn } from '../types.js';
import { Live } from './render.js';
import { isFail } from './rest.js';
import { DISCONNECTED, ID, type DiscordToolAccess } from './tools.js';

const TRIES = 20; // a job that ran at the start can end before the bridge is connected
const TRIES_ON = 3; // connected: its channel check may still be going

/** What is posted: a good result as it is; what went wrong says which job. */
function wordsOf(name: string, run: Parameters<DeliveryFn>[1]): string {
  if (run.status === 'done' && run.text.trim()) return run.text;
  const head = `Scheduled job "${name}" ${run.status === 'needs-you' ? 'needs you' : run.status}${(run.count ?? 1) > 1 ? ` (${run.count} times)` : ''}${run.why ? `: ${run.why}` : ''}`;
  return run.text.trim() && run.text !== run.why ? `${head}${run.why ? '\n' : ': '}${run.text}` : head;
}

export const discordDelivery = (access: () => DiscordToolAccess | undefined, wait = () => new Promise<void>((r) => { setTimeout(r, 1000); })): DeliveryFn => async (job, run, target, signal) => {
  if (!target || !ID.test(target)) throw new Error('it needs a channel or thread id, like discord:123456789012345678');
  for (let tries = 1, on = 0; ; tries++) {
    const a = access();
    const permit = a ? await a.target(target, false, signal) : DISCONNECTED;
    if (a && typeof permit !== 'string') {
      const live = new Live();
      live.text(a.host.redact(wordsOf(job.name, run)));
      const parts = live.take();
      for (const [i, part] of parts.entries()) {
        const r = await a.sender.post(target, { content: a.host.redact(part) }, permit);
        if (isFail(r)) throw new Error(`${i ? `sent ${i} of ${parts.length} messages. ` : ''}${r.message || 'Discord could not complete the request.'}`);
      }
      return;
    }
    if (a) on++;
    if (signal.aborted || tries >= TRIES || on >= TRIES_ON) throw new Error(String(permit));
    await wait();
  }
};
