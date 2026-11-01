import type { Engines } from './ProviderBanner.js';
import { dollars, UNKNOWN_TITLE } from './unknown.js';
import type { Sess } from './state.js';

export const STATUS_WORD: Record<string, string> = { idle: 'Idle', running: 'Running', waiting: 'Waiting for you', closed: 'Closed' };

export interface StatusItem { key: 'status' | 'context' | 'cost' | 'reconnecting' | 'model' | 'totals'; text: string; title?: string; label?: string; status?: string }

/** The status bar's items: the selected session's state on the left, the connection and the model on the right. The provider problem is `problemOf`. */
export function statusItems(sess: Pick<Sess, 'status' | 'cost' | 'costUnknown'> | undefined, reconnecting: boolean, extra: { context?: { text: string; title?: string }; model?: string; totals?: { need: number; running: number; spentToday: number } }): { left: StatusItem[]; right: StatusItem[] } {
  const t = extra.totals;
  // no session (the Agents view): the board's totals, so the bar never looks broken
  const left: StatusItem[] = !sess && t ? [
    { key: 'totals', text: t.need ? `${t.need} need you` : 'Nothing needs you' },
    { key: 'totals', text: t.running ? `${t.running} running` : 'None running' },
    { key: 'totals', text: `${dollars(t.spentToday, 2)} today` },
  ] : sess ? [
    { key: 'status', text: STATUS_WORD[sess.status] ?? sess.status, status: sess.status },
    ...(extra.context ? [{ key: 'context' as const, text: extra.context.text, ...(extra.context.title ? { title: extra.context.title } : {}) }] : []),
    { key: 'cost', text: dollars(sess.cost, 4, sess.costUnknown), label: 'Session cost', ...(sess.costUnknown ? { title: UNKNOWN_TITLE } : {}) },
  ] : [];
  const right: StatusItem[] = [
    ...(reconnecting ? [{ key: 'reconnecting' as const, text: 'Reconnecting to the server…' }] : []),
    ...(sess && extra.model ? [{ key: 'model' as const, text: extra.model }] : []),
  ];
  return { left, right };
}

/** The selected session's provider problems (spec 9.5): nothing when no session is selected or its provider is fine. */
export function problemOf(engines: Engines, engine: string | undefined): string | undefined {
  const p = engine === undefined ? undefined : engines.find((e) => e.id === engine);
  if (!p || (p.installed && p.loggedIn)) return undefined;
  return p.problems.join(' ') || 'The engine is not ready.';
}
