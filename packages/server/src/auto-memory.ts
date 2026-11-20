import fs from 'node:fs';
import { firstSeen } from './auto-jobs.js';
import path from 'node:path';
import type { EngineSession, TurnResult } from '@reins/core';
import { folderKey } from './growth-types.js';
import type { AutoIdle, AutoLane, AutoRow, GrowthMemory, Preference } from './growth-types.js';
import { cheapestModel, clean, commandLike, lowestEffort, norm, promptOf, refused, verifyTake } from './extract.js';
import type { Candidate, ExtractMod } from './extract.js';
import type { ProviderManifest } from './mods/types.js';
import type { MakeEngine } from './session.js';
import type { MemoryCore } from './settings.js';
import type { Store } from './store.js';
export type AutoMemory = AutoLane;

export const NO_TOOLS = 'Reins does not allow tools while it looks for things to remember.';
export const CLOSE_MS = 10_000;
const SETTLE_MS = 5_000;
const MAX_USD = 0.05;
const FIRST_COST = 0.01;
const PROMPT_CHARS = 6_000;
const MAX_PREFS = 50;
const TOLD_DAY = 50;
const UNDO_DAYS = 90;
const REASON_MAX = 200;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOT_OPEN = 'cwd must be the folder of an open session.';
const KEY_WORDS = 'Not remembered: it looked like a password or key.';
const CMD_WORDS = 'Not remembered: it looks like a command. Add it in Memory > Preferences if you mean it.';
const FULL_WORDS = `Not remembered: this project already keeps ${MAX_PREFS} preferences. Hide one in Memory > Preferences.`;

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
/** The start of the local day of 	. */
export const midnight = (t: number): number => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms).unref?.(); });

/** Rejects with the timeout words after `ms`. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_r, reject) => { timer = setTimeout(() => reject(new Error(`the AI took longer than ${Math.round(ms / 1000)} s.`)), ms); });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

interface Lane { latest: AutoIdle; busy: boolean; again: boolean; lastCall?: number }

export function createAutoMemory(o: {
  store: Pick<Store, 'readLog' | 'autoSeen' | 'putAutoSeen' | 'addAutoCall' | 'autoCalls'>;
  memory: Pick<GrowthMemory, 'on' | 'prefs' | 'addPref' | 'remember' | 'ledger'>;
  core: () => MemoryCore; extractMod: () => ExtractMod | undefined;
  makeEngine: MakeEngine; provider: (id: string) => Pick<ProviderManifest, 'models' | 'defaultModel' | 'efforts'> | undefined;
  /** True when the provider's consent is recorded: a background pass never asks. */
  allowed: (provider: string) => boolean;
  home: string; red: (s: string) => string; has: (s: string) => boolean; clock?: () => number;
}): AutoMemory {
  const clock = o.clock ?? Date.now;
  const from = new Map<string, number>();
  const lanes = new Map<string, Lane>();
  const inflight = new Set<Promise<void>>();
  const sessions = new Set<EngineSession>();
  // The one queue of this instance: one call at a time, the cap checked and the call recorded inside one link.
  let tail: Promise<void> = Promise.resolve();
  let capNoted = -1;

  const off = (): boolean => !o.memory.on() || !o.core().auto;
  // Derived from the store every time, so a restart keeps it.
  const pausedUntil = (t: number): number | undefined => {
    const ms = o.core().autoPauseHours * HOUR;
    const failed = o.store.autoCalls(t - ms).filter((c) => !c.ok).map((c) => c.at);
    return failed.length ? Math.max(...failed) + ms : undefined;
  };
  // Rows after the watermark; on first sight, only the rows after the boundary taken at the first idle (firstSeen).
  const unread = (id: string) => {
    const seen = o.store.autoSeen(id, 'said');
    const rows = o.store.readLog(id, seen ?? 0);
    return { rows: seen === undefined ? rows.filter((r) => r.seq > (from.get(id) ?? 0)) : rows, last: rows.at(-1)?.seq };
  };
  const skipAll = (id: string): void => {
    const { last } = unread(id);
    if (last !== undefined) o.store.putAutoSeen(id, 'said', last);
  };
  const track = (p: Promise<void>): void => {
    const q = p.catch(() => undefined).finally(() => { inflight.delete(q); });
    inflight.add(q);
  };

  function kick(l: Lane): void {
    if (l.busy) { l.again = true; return; }
    l.busy = true;
    track(go(l));
  }

  async function go(l: Lane): Promise<void> {
    try {
      await sleep(o.core().autoWaitMs);
      const gap = l.lastCall === undefined ? 0 : l.lastCall + o.core().autoGapMin * 60_000 - clock();
      if (gap > 0) await sleep(gap);
      await pass(l);
    } finally {
      l.busy = false;
      if (l.again) { l.again = false; kick(l); }
    }
  }

  async function pass(l: Lane): Promise<void> {
    l.again = false;
    const s = l.latest;
    if (off()) { skipAll(s.sessionId); return; }
    const mod = o.extractMod();
    if (!mod) return;
    const { rows, last } = unread(s.sessionId);
    if (last === undefined) return;
    const max = o.core().autoMaxChars;
    const texts: Array<{ seq: number; text: string }> = [];
    for (const r of rows) {
      const d = r.data as { role?: unknown; text?: unknown; by?: unknown; fromCards?: unknown } | null;
      if (r.type !== 'message' || d?.role !== 'user' || d.by !== undefined || d.fromCards || typeof d.text !== 'string' || d.text.trimStart().startsWith('/')) continue;
      const c = clean(d.text, max);
      if (c !== undefined) texts.push({ seq: r.seq, text: o.red(c) });
    }
    // Newest kept, 6,000 chars in all; older ones past the cap are skipped.
    const messages: typeof texts = [];
    let room = PROMPT_CHARS;
    for (const m of texts.reverse()) {
      room -= JSON.stringify({ msg: m.seq, text: m.text }).length + 1;
      if (room < 0) break;
      messages.unshift(m);
    }
    if (!messages.length) { o.store.putAutoSeen(s.sessionId, 'said', last); return; }
    const link = tail.then(() => call(l, s, mod, messages, last));
    tail = link.catch(() => undefined);
    await link;
  }

  async function call(l: Lane, s: AutoIdle, mod: ExtractMod, messages: Array<{ seq: number; text: string }>, last: number): Promise<void> {
    if (off() || !o.allowed(s.provider)) return;
    const p = o.provider(s.provider);
    if (!p) return;
    const c = o.core();
    const at = clock();
    if (pausedUntil(at) !== undefined) return;
    const today = o.store.autoCalls(midnight(at));
    const left = c.autoCentsDay / 100 - today.reduce((n, x) => n + (x.usd ?? 0), 0);
    const lastCost = today.filter((x) => typeof x.usd === 'number').sort((a, b) => a.at - b.at).at(-1)?.usd ?? FIRST_COST;
    if (c.autoCentsDay > 0 && (left <= 0 || left < lastCost)) {   // 0: no daily limit (the owner sets one or there is none)
      if (c.autoCentsDay > 0 && capNoted !== midnight(at)) {
        capNoted = midnight(at);
        s.log('auto', { at, words: `Reins stopped looking for things to remember today: the daily limit of $${(c.autoCentsDay / 100).toFixed(2)} is spent.` });
      }
      return;
    }
    const shown = await o.memory.prefs(s.cwd, false);
    if ('error' in shown) return;
    const rules = shown.filter((x) => x.by === 'auto').map((x) => ({ id: x.id, text: o.red(x.text) }));
    const prompt = promptOf(mod.prompt, { messages, rules, hints: mod.hints, max: mod.maxItems });

    const provider = s.provider;
    const model = cheapestModel(p);
    const effort = lowestEffort(p);
    const autoDir = path.join(o.home, 'auto');
    const store = folderKey(s.cwd);
    l.lastCall = at;
    let r: TurnResult | undefined;
    let reason = '';
    try {
      fs.mkdirSync(autoDir, { recursive: true });
      const engine = o.makeEngine({ provider, model, ...(effort ? { effort } : {}), onApprove: async () => ({ behavior: 'deny', message: NO_TOOLS }), onLive: () => {} });
      const es = await engine.open({ cwd: autoDir, readOnly: true, policy: () => ({ mode: 'read-only', guards: [], allowShell: false }), maxUsd: c.autoCentsDay > 0 ? Math.min(MAX_USD, left) : MAX_USD, lean: true });
      sessions.add(es);
      try { r = await within(es.turn(prompt), c.autoTimeoutMs); } finally { await within(es.close(), CLOSE_MS).catch(() => undefined); sessions.delete(es); }
      if (r.isError) reason = r.text || 'the AI answered with an error';
    } catch (e) {
      reason = e instanceof Error ? e.message : String(e);
    }
    const ms = clock() - at;
    const usd = typeof r?.cost === 'number' ? r.cost : undefined;
    if (reason) {
      o.store.addAutoCall({ at, store, ...(usd !== undefined ? { usd } : {}), ms, ok: false });
      // One calm row a day: only the first failure since local midnight logs it.
      if (o.store.autoCalls(midnight(at)).filter((x) => !x.ok).length === 1) {
        const h = c.autoPauseHours;
        // Mid-sentence: a leading capital goes lower case unless it starts a capitalised word (ENOENT, API).
        const why = cut(o.red(reason).trim(), REASON_MAX).replace(/\.$/, '').replace(/^[A-Z](?![A-Z])/, (ch) => ch.toLowerCase());
        s.log('auto', { at: clock(), words: `Could not look for things to remember: ${why}. Reins tries again in ${h} ${h === 1 ? 'hour' : 'hours'}.` });
      }
      return;
    }
    o.store.addAutoCall({ at, store, usd: usd ?? lastCost, ms, ok: true });
    const keep = await keepAll(s, r!.text, messages, mod, shown, rules);
    s.log('auto_spent', { at, usd: usd ?? lastCost, ms, kept: keep.kept, dropped: keep.dropped });
    if (!keep.closed) o.store.putAutoSeen(s.sessionId, 'said', last);
  }

  // 6.2 steps 9 and 10. The refusal words need the reason, so `verifyTake` runs without the refusal lists and the same checks follow here.
  async function keepAll(s: AutoIdle, reply: string, messages: Array<{ seq: number; text: string }>, mod: ExtractMod, shown: Preference[], rules: Array<{ id: string; text: string }>) {
    const v = verifyTake(reply, { messages, ruleIds: rules.map((x) => x.id), max: mod.maxItems, refuse: [], danger: [], has: () => false });
    let kept = 0;
    let closed = false;
    const at = clock();
    const ledger = await o.memory.ledger(s.cwd, 500, 'auto');
    const rows = 'error' in ledger ? [] : ledger;
    const undone = new Set(rows.filter((x) => x.undone !== undefined && x.undone >= at - UNDO_DAYS * DAY).map((x) => norm(x.title)));
    let told = rows.filter((x) => x.what === 'told' && x.op === 'write' && x.at >= midnight(at)).length;
    let count = shown.length;
    const tell = (row: Omit<AutoRow, 'at'>) => { s.log('auto', { at, ...row }); };
    for (const k of v.kept) {
      if (refused(k.quote, mod.refuse, o.has)) { tell({ words: KEY_WORDS }); continue; }
      const from = { sessionId: s.sessionId, seq: k.msg };
      if (k.as === 'rule') {
        if (commandLike(k.quote, mod.danger)) { tell({ words: CMD_WORDS }); continue; }
        if (shown.some((x) => norm(x.text) === norm(k.quote)) || undone.has(norm(cut(k.quote, 200)))) continue;
        if (!k.replaces && count >= MAX_PREFS) { tell({ words: FULL_WORDS }); continue; }
        const a = await o.memory.addPref(s.cwd, k.quote, from, { by: 'auto', ...(k.replaces ? { replaces: k.replaces } : {}) });
        if ('error' in a) { closed ||= a.error === NOT_OPEN; continue; }
        if (!k.replaces) count++;
        shown.push(a.preference);
        kept++;
        const old = k.replaces ? rules.find((x) => x.id === k.replaces)?.text : undefined;
        tell({ ...(a.seq !== undefined ? { seq: a.seq } : {}), what: 'rule', title: a.preference.text, ...(old !== undefined ? { replacedTitle: old } : {}) });
      } else {
        if (undone.has(norm(cut(k.quote, 80))) || told >= TOLD_DAY) continue;
        const a = await written(s, k, from);
        if ('error' in a) { closed ||= a.error === NOT_OPEN; continue; }
        if ('skipped' in a) { tell({ words: `Not remembered: ${a.skipped}` }); continue; }
        if (a.duplicate) continue;
        told++;
        kept++;
        tell({ ...(a.seq !== undefined ? { seq: a.seq } : {}), what: 'told', title: k.quote });
      }
    }
    return { kept, dropped: v.dropped, closed };
  }

  const written = (s: AutoIdle, k: Candidate, from: { sessionId: string; seq: number }) =>
    o.memory.remember(s.cwd, { purpose: 'note', title: cut(k.quote, 80), text: k.quote, inferred: false, ...(k.key ? { key: k.key } : {}), by: { session: s.sessionId } }, { by: 'auto', from, what: 'told' });

  return {
    idle(i) {
      try {
        if (i.fenced) return;
        if (!from.has(i.sessionId) && o.store.autoSeen(i.sessionId, 'said') === undefined) from.set(i.sessionId, firstSeen(o.store.readLog(i.sessionId, 0)));
        if (off()) { skipAll(i.sessionId); return; }
        if (!o.extractMod()) return;
        const l = lanes.get(i.sessionId) ?? { latest: i, busy: false, again: false };
        l.latest = i;
        lanes.set(i.sessionId, l);
        kick(l);
      } catch { /* automatic memory never breaks a session */ }
    },
    async settle() {
      if (!inflight.size) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), SETTLE_MS); });
      const how = await Promise.race([Promise.allSettled([...inflight]).then(() => 'in' as const), late]);
      clearTimeout(timer);
      if (how === 'late') for (const es of sessions) void within(es.close(), CLOSE_MS).catch(() => undefined);
    },
  };
}
