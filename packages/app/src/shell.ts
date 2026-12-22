import type { LogRow } from '@reins/server/store.js';
import { duration } from './elapsed.js';
import { brief, briefWords, UNKNOWN_TITLE } from './unknown.js';
import type { Sess } from './state.js';

export const STATUS_WORD: Record<string, string> = { idle: 'Idle', running: 'Running', waiting: 'Waiting for you', closed: 'Closed' };

/** When the session last became busy (the first running or waiting status of the stretch it is in), or nothing when it is not busy. */
export function busySince(rows: LogRow[]): number | undefined {
  let since: number | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.type !== 'status') continue;
    const s = (r.data as { status?: string } | null)?.status;
    if (s !== 'running' && s !== 'waiting') break;
    since = r.ts;
  }
  return since;
}

/** The items with the seconds of the running turn after the status word ("Running · 1m 20s"); `at` is the clock. Nothing is added while the session is not running or its start is not known. */
export const withElapsed = (items: StatusItem[], since: number | undefined, at: number): StatusItem[] =>
  since === undefined ? items : items.map((i) => (i.key === 'status' && i.status === 'running' ? { ...i, text: `${i.text} · ${duration(Math.max(0, at - since))}` } : i));

export interface StatusItem { key: 'status' | 'context' | 'cost' | 'reconnecting' | 'model' | 'totals'; text: string; title?: string; label?: string; status?: string }

/** The status bar's items: the selected session's state on the left, the connection and the model on the right. The provider problem is `problemOf`. */
export function statusItems(sess: Pick<Sess, 'status' | 'cost' | 'costUnknown'> | undefined, reconnecting: boolean, extra: { context?: { text: string; title?: string }; model?: string; totals?: { need: number; running: number; spentToday: number }; live?: { cost: number; noCost?: true }; onScreen?: boolean }): { left: StatusItem[]; right: StatusItem[] } {
  const t = extra.totals;
  const busy = sess?.status === 'running' || sess?.status === 'waiting';
  // a reply's cost is saved when it ends, so while one is open the figure says so; `live` is what its calls have cost up to now
  const live = busy ? extra.live : undefined;
  const unknown = !!(sess?.costUnknown || live?.noCost);
  const cost = !sess ? '' : live ? (unknown ? briefWords(sess.cost + live.cost, true) : `${brief(sess.cost + live.cost)} so far`) : busy && !sess.costUnknown ? (sess.cost === 0 ? 'Cost shows after this reply' : `${brief(sess.cost)} + this reply`) : briefWords(sess.cost, sess.costUnknown);
  // no session (the Agents view): the board's totals, so the bar never looks broken
  const left: StatusItem[] = !sess && t ? [
    { key: 'totals', text: t.need ? `${t.need} need you` : 'Nothing needs you' },
    { key: 'totals', text: t.running ? `${t.running} running` : 'None running' },
    { key: 'totals', text: `${brief(t.spentToday)} today` },
  ] : sess ? [
    // a waiting chat on screen says it with its question card: no second word here
    ...(extra.onScreen && sess.status === 'waiting' ? [] : [{ key: 'status' as const, text: STATUS_WORD[sess.status] ?? sess.status, status: sess.status }]),
    ...(extra.context ? [{ key: 'context' as const, text: extra.context.text, ...(extra.context.title ? { title: extra.context.title } : {}) }] : []),
    { key: 'cost', text: cost, label: 'Chat cost', ...(unknown ? { title: UNKNOWN_TITLE } : live ? { title: 'What this chat has cost so far. The reply is still going.' } : busy ? { title: "Reins adds a reply's cost when the reply ends." } : {}) },
  ] : [];
  const right: StatusItem[] = [
    ...(reconnecting ? [{ key: 'reconnecting' as const, text: 'Reconnecting to the server…' }] : []),
    ...(sess && extra.model ? [{ key: 'model' as const, text: extra.model }] : []),
  ];
  return { left, right };
}

/** What the server serves for a provider: ready or not, and the words. The app only shows them. */
export interface ServedProvider { id: string; ready?: boolean; words?: string; login?: boolean }

/** The selected session's provider problem (spec 9.5): the words the server gave, or nothing when no session is selected or its provider is ready. */
export function problemOf(providers: ServedProvider[], engine: string | undefined): string | undefined {
  const p = engine === undefined ? undefined : providers.find((x) => x.id === engine);
  return p?.ready === false ? p.words || 'The engine is not ready.' : undefined;
}
