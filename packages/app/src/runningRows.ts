// W44 T5: the Running page's rows. A pure function from the `/api/running` body; the page only draws them.
import type { rollUp } from '@reins/server/running.js';

export type RunningBody = ReturnType<typeof rollUp>;
export type Kind = 'chat' | 'playbook' | 'scheduled' | 'parallel' | 'queued' | 'background' | 'finished' | 'hold';
export type Act = 'open' | 'stop' | 'agents' | 'stopAll' | 'log' | 'takeBack';

/** One row: `words` is its status line, `detail` a second line, `meta` the small print (time, cost). `id` is the background id, run id or hold name; `chat` the chat to open. */
export interface Row { key: string; kind: Kind; title: string; words: string; detail?: string; meta: string[]; since?: number; id?: string; chat?: string; ask?: { id: string; words: string }; menu: Act[] }

/** What each kind of row offers, by kind (a table, not a branch). */
export const MENU: Record<Kind, Act[]> = {
  chat: ['open', 'stop'], playbook: ['open', 'stop'], scheduled: ['open', 'stop'], parallel: ['agents', 'stopAll'],
  background: ['log', 'open', 'stop'], finished: ['log', 'open'], hold: ['takeBack', 'open'], queued: [],
};
export const LABEL: Record<Act, string> = { open: 'Open as tab', stop: 'Stop', agents: 'Open in Agents', stopAll: 'Stop all…', log: 'Open log', takeBack: 'Take back control' };

const pad = (n: number) => String(n).padStart(2, '0');
/** `45s`, `2m 10s`, `12m`, `1h 5m`. */
export function span(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60);
  return s < 60 ? `${s}s` : m < 10 ? (s % 60 ? `${m}m ${s % 60}s` : `${m}m`) : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
const money = (n: number) => `$${n.toFixed(2)}`;
const spent = (c: { usd: number; unknown: boolean }) => (c.unknown && c.usd === 0 ? 'cost unknown' : money(c.usd));
const clock = (t: number) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const newest = (a: Row, b: Row) => (b.since ?? 0) - (a.since ?? 0);

export function runningRows(b: RunningBody): { now: Row[]; finished: Row[] } {
  const ago = (t?: number) => (t === undefined ? [] : [span(b.now - t)]);
  const cost = (c?: number) => (c === undefined ? [] : [money(c)]);
  const grouped = new Set(b.parallel.flatMap((r) => r.tasks.map((t) => t.sessionId)));
  const rows: Row[] = [];

  for (const c of b.chats) {
    if (grouped.has(c.id)) continue;   // a task chat is counted under its run
    const kind: Kind = c.job ? 'scheduled' : c.playbook ? 'playbook' : 'chat';
    const need = c.status === 'waiting';
    const work = need ? 'needs you' : `${c.playbook ? 'playbook, ' : ''}${c.job ? 'running' : 'working'} ${c.since === undefined ? '' : span(b.now - c.since)}`.trim();
    rows.push({ key: `chat:${c.id}`, kind, title: c.job ? `Scheduled: ${c.job.name}` : c.title || 'Untitled chat', words: work, meta: [...(need ? ago(c.since) : []), spent(c.cost)], ...(c.since !== undefined ? { since: c.since } : {}), chat: c.id, menu: MENU[kind] });
  }
  for (const r of b.parallel) {
    const tasks = b.chats.filter((c) => r.tasks.some((t) => t.sessionId === c.id));
    rows.push({ key: `run:${r.id}`, kind: 'parallel', title: r.title, words: `${tasks.filter((c) => c.status === 'running').length} of ${r.tasks.length} tasks running`, detail: r.tasks.map((t) => t.name).join(', '), meta: [money(tasks.reduce((n, c) => n + c.cost.usd, 0))], id: r.id, menu: MENU.parallel });
  }
  for (const q of b.queue.waiting) {
    const ask = b.queue.ask?.id === q.id ? b.queue.ask : undefined;
    rows.push({ key: `queue:${q.id}`, kind: 'queued', title: q.name, words: `waits: ${q.why ?? 'for its turn'}`, meta: [`for ${span(b.now - q.since)}`], since: q.since, ...(ask ? { ask } : {}), menu: MENU.queued });
  }
  for (const i of b.background.filter((x) => x.state === 'running')) {
    rows.push({ key: `bg:${i.id}`, kind: 'background', title: i.name, words: `running ${span(b.now - i.startedAt)}`, ...(i.lastLine ? { detail: i.lastLine } : {}), meta: cost(i.cost), since: i.startedAt, id: i.id, chat: i.sessionId, menu: MENU.background });
  }
  for (const h of b.holds) {
    rows.push({ key: `hold:${h.name}`, kind: 'hold', title: h.words, words: h.title, meta: ago(h.since), since: h.since, id: h.name, chat: h.sessionId, menu: MENU.hold });
  }

  const finished = b.background.filter((x) => x.state === 'ended').map((i): Row => ({
    key: `end:${i.id}:${i.startedAt}`, kind: 'finished', title: i.name, words: i.why ? i.why : `ended, exit ${i.exit ?? '?'}`, since: i.endedAt ?? i.startedAt,
    meta: [span((i.endedAt ?? i.startedAt) - i.startedAt), clock(i.startedAt), ...cost(i.cost)], id: i.id, chat: i.sessionId, menu: MENU.finished,
  }));
  return { now: rows.sort(newest), finished: finished.sort(newest) };
}
