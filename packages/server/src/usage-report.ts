// The Usage page's answer, made from the table's sums (W55).
import type { Store, UsageSum } from './store.js';
import type { Sums, UsageReport, Who } from './usage-types.js';

const WHO: Record<Who, string> = {
  chat: 'Your chats', scheduled: 'Scheduled chats', helper: 'Helpers', step: 'Playbook steps', review: 'Reviews', learn: 'Learning', other: 'Not known',
};

/** A question the report does not answer: a route says its words with a 400. */
export class BadUsageQuestion extends Error {}

const zero = (): Sums => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, noTokens: 0, noCost: 0 });
const add = (to: Sums, s: Sums) => { for (const k of Object.keys(zero()) as Array<keyof Sums>) to[k] += s[k]; };
const tokens = (s: Sums) => s.input + s.output + s.cacheRead + s.cacheWrite;

export function report(
  store: Pick<Store, 'usageSums'>,
  { days, now, labelOf }: { days: number; now: number; labelOf: (model: string) => string },
): Omit<UsageReport, 'filling' | 'unread' | 'catalogAt'> {
  if (![7, 30, 90].includes(days)) throw new BadUsageQuestion('Usage can be shown for 7, 30 or 90 days.');
  const today = new Date(now);
  // By calendar date, not by 24 hour steps: a day the clocks change is 23 or 25 hours long.
  const day = (back: number) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back, 12);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const from = day(days - 1);
  const to = day(0);
  const { sums, unsure } = store.usageSums(from, to);

  const perDay = new Map<string, UsageReport['days'][number]>();
  const perChat = new Map<string, UsageReport['chats'][number]>();
  const who = new Map((Object.keys(WHO) as Who[]).map((w) => [w, { who: w, label: WHO[w], ...zero() }]));
  const chatIds = new Set<string>();
  const into = <T extends Sums>(map: Map<string, T>, key: string, make: () => T, s: UsageSum) => {
    let row = map.get(key);
    if (!row) map.set(key, (row = make()));
    add(row, s);
    return row;
  };
  for (const s of sums) {
    into(perDay, JSON.stringify([s.day, s.model]), () => ({ day: s.day, model: s.model, label: labelOf(s.model), ...zero() }), s);
    add(who.get(s.who) ?? who.get('other')!, s);
    if (s.chat !== null) chatIds.add(s.chat);
    // Calls with no chat have one row for each `who`, so the page can say where they came from.
    const row = into(perChat, JSON.stringify([s.chat, s.chat === null ? s.who : null]), () => ({ chat: s.chat, cwd: null, ...(s.chat === null ? { who: s.who } : {}), ...zero() }), s);
    if (s.chat !== null) row.cwd ??= s.cwd;
  }
  return {
    from, to, unsure, chatCount: chatIds.size,
    days: [...perDay.values()],
    who: [...who.values()],
    chats: [...perChat.values()].sort((a, b) => b.cost - a.cost || tokens(b) - tokens(a)).slice(0, 10),
  };
}
