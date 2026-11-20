import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseWorkflow, printWorkflow, type Diagnostic, type Receipt, type RunSnapshot } from '@reins/core';
import { chatDefaults, chatDraftText, type ChatMessage } from './chat-draft.js';
import { folderKey, type ChatFrom, type DraftRow, type Draft, type DraftFail, type DraftPatch, type Drafts, type GrowthMemory, type StoreKey, type TidyReport, type WorkflowDraft, type WorkflowPreview } from './growth-types.js';
import { loadWorkflowText } from './run-cli.js';
import { defaults, draftFromRun, lineDiff, safeTask } from './run-draft.js';
import type { PointRow, ProjectCheck } from './safety-types.js';
import { KEY_IN_WORKFLOW, type Redactor } from './secrets.js';
import { under } from './session.js';
import { readDrafts, readMemory, readSetting } from './settings.js';
import type { Store } from './store.js';
import { writeWorkflow } from './workflow-files.js';

const finished = (s: RunSnapshot): boolean => s.status === 'done';

/** W5: the draft made from a plain chat (spec 9.1). `Drafts` is growth-types.ts; the server reads this through the returned type. */
export interface ChatDrafts {
  fromChat(o: { cwd: string; sessionId: string; upTo: number; by?: 'user' | 'auto'; log?: (type: 'draft', data: DraftRow) => void }): Promise<{ draft: Draft } | DraftFail | undefined>;
}

const DAY = 86_400_000;
/** The start of the local day of `t`. */
const midnight = (t: number): number => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const MAX_TEXT = 100_000;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OPEN_WORDS = 'cwd must be the folder of an open session.';
const DECIDED = 'This draft was already decided.';
const MEMORY_OFF = 'Memory is off. Turn it on in Settings.';
const GONE = 'That run is no longer stored. Edit the text to keep this draft.';
const MAX_OPEN = 20;
const HOUR = 3_600_000;

const fail = (code: DraftFail['code'], error: string): DraftFail => ({ error, code });
const isFail = (r: unknown): r is DraftFail => typeof r === 'object' && r !== null && 'error' in r;
const firstError = (ds: Diagnostic[]): string | undefined => ds.find((x) => x.severity === 'error')?.message;

export function createDrafts(d: { store: Store; home: string; redactor?: Redactor; memory?: GrowthMemory; openCwds: () => string[]; clock?: () => number }): Drafts & ChatDrafts {
  const clock = d.clock ?? Date.now;
  const red = <T>(v: T): T => (d.redactor ? d.redactor.redactJson(v) : v);
  const isOpen = (cwd: string) => d.openCwds().some((c) => folderKey(c) === folderKey(cwd));

  const keyOf = async (cwd: string): Promise<StoreKey> => (d.memory ? d.memory.storeOf(cwd) : folderKey(cwd));
  const target = (cwd: string, b: WorkflowDraft) => (b.scope === 'user' ? path.join(d.home, 'workflows', `${b.name}.reins.md`) : path.join(cwd, '.reins', 'workflows', `${b.name}.reins.md`));
  const shown = (b: WorkflowDraft) => `${b.scope === 'user' ? '~/' : ''}.reins/workflows/${b.name}.reins.md`;

  const inflight = new Map<StoreKey, Promise<{ tidy: TidyReport } | DraftFail | undefined>>();
  const tidyKey = (key: StoreKey) => `growth.tidy.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
  const lastTidy = (key: StoreKey) => d.store.getSetting(tidyKey(key)) as { report: TidyReport; goodAt?: number } | undefined;

  /** The playbook draft of this store, for an open folder; else the refusal. A stored note or hide draft (from before W6-U) is not found. */
  async function load(id: string, cwd: string): Promise<(Draft & { body: WorkflowDraft }) | DraftFail> {
    if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
    const draft = d.store.getDraft(id);
    if (!draft || draft.body.what !== 'workflow' || draft.store !== (await keyOf(cwd))) return fail(404, 'No such draft.');
    return draft as Draft & { body: WorkflowDraft };
  }

  /** Open or applying playbook drafts of the store: what the cap counts. Old note and hide drafts never block a new one. */
  const countOpen = (key: StoreKey): number => d.store.listDrafts(key, ['open', 'applying']).filter((x) => x.body.what === 'workflow').length;

  /** The store key for a chat of an open folder in this store, or the refusal (the W4 checks of fromRun). */
  async function ownChat(cwd: string, sessionId: string): Promise<StoreKey | DraftFail> {
    if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
    const key = await keyOf(cwd);
    const session = d.store.getSession(sessionId);
    if (!session || (await keyOf(session.cwd)) !== key) return fail(404, 'No such chat in this folder.');
    if (countOpen(key) >= MAX_OPEN) return fail(400, `${MAX_OPEN} drafts are waiting. Approve or discard some first.`);
    return key;
  }

  /** A chat draft: the text is the kept messages (or the hand text); every line is new. */
  function chatPreview(b: WorkflowDraft, from: ChatFrom, cwd: string): WorkflowPreview {
    const file = target(cwd, b);
    const rows = d.store.readLog(from.sessionId);
    const messages = rows.filter((r) => from.seqs.includes(r.seq)).map((r) => ({ seq: r.seq, text: String((r.data as { text?: unknown } | undefined)?.text ?? '') }));
    const confirmed = d.store.getSetting(`check.${createHash('sha256').update(folderKey(cwd)).digest('hex').slice(0, 12)}`) as ProjectCheck | undefined;
    const text = b.text ?? chatDraftText({ messages, keep: b.keep, name: b.name, task: b.task, ...(confirmed?.command !== undefined ? { test: confirmed.command } : {}) });
    // Every message of the chat is a step, its id the message's seq (what `keep` holds), so a tick maps to the saved choice and an unticked message stays listed.
    const keepSet = new Set(b.keep ?? from.seqs.map(String));
    const steps: WorkflowPreview['steps'] = messages.map((m) => ({ id: String(m.seq), kind: '', title: (m.text.split('\n')[0] ?? '').slice(0, 120), depth: 0, ran: false, passed: 0, failed: 0, kept: keepSet.has(String(m.seq)) }));
    return red({ text, lines: lineDiff('', text), diagnostics: loadWorkflowText(text, file).diagnostics, steps, source: null, target: file, chat: { messages: steps.filter((s) => s.kept).length, files: from.files, checks: from.checks } });
  }

  function preview(b: WorkflowDraft, cwd: string): WorkflowPreview {
    if ('chat' in b.from) return chatPreview(b, b.from, cwd);
    const file = target(cwd, b);
    const run = 'chat' in b.from ? undefined : d.store.loadRun(b.from.runId);
    const wf = run?.snapshot.workflow ?? (b.text !== undefined ? parseWorkflow(b.text).workflow : undefined);
    let text = b.text ?? '';
    let steps: WorkflowPreview['steps'] = [];
    let lines: WorkflowPreview['lines'] = lineDiff('', text);
    if (wf) {
      const r = draftFromRun({ workflow: wf, events: run?.snapshot.events ?? [], body: b });
      text = r.text;
      steps = r.steps;
      lines = lineDiff(r.base, r.text);
    }
    const diagnostics: Diagnostic[] = !run && b.text === undefined ? [{ severity: 'error', message: GONE, pos: { line: 1, col: 1 } }] : loadWorkflowText(text, file).diagnostics;
    // ponytail: reads the whole session log for one row; an index by run id if logs get big.
    const rid = 'chat' in b.from ? undefined : b.from.runId;
    const row = run ? d.store.readLog(b.from.sessionId).filter((r) => r.type === 'receipt' && r.runId === rid).pop() : undefined;
    const rec = row?.data as Receipt | undefined;
    const source = rec ? { status: rec.status, turns: rec.totalTurns, ms: rec.totalTimeMs, usd: rec.totalCostUsd, unpriced: (rec.unpricedTurns ?? 0) > 0 } : null;
    return red({ text, lines, diagnostics, steps, source, target: file });
  }

  const answer = (id: string, cwd: string): { draft: Draft; preview?: WorkflowPreview } | DraftFail => {
    const draft = d.store.getDraft(id);
    if (!draft || draft.body.what !== 'workflow') return fail(404, 'No such draft.');
    return { draft: red(draft), preview: preview(draft.body, cwd) };
  };

  /** Approve or discard one playbook draft. A draft that is not one answers 404 (load). */
  async function decide(id: string, cwd: string, to: 'approved' | 'discarded'): Promise<{ draft: Draft } | DraftFail> {
    const r = await load(id, cwd);
    if (isFail(r)) return r;
    if (r.state !== 'open') return fail(409, DECIDED);
    // The text an approve writes, or the words that refuse it.
    const printed = (b: WorkflowDraft): { text: string } | DraftFail => {
      const p = preview(b, cwd);
      const bad = firstError(p.diagnostics);
      return bad !== undefined ? fail(400, `Fix the errors first: ${bad}.`) : { text: p.text };
    };
    if (to === 'approved') {
      const first = printed(r.body);
      if ('error' in first) return first;
    }
    if (to === 'discarded') {
      if (!d.store.setDraftState(id, 'open', 'discarded', { decidedAt: clock() })) return fail(409, DECIDED);
      return { draft: red(d.store.getDraft(id)!) };
    }

    if (!d.store.setDraftState(id, 'open', 'applying')) return fail(409, DECIDED);
    // A change may have landed since the read: the body that is applied is the one stored now.
    const b = d.store.getDraft(id)!.body as WorkflowDraft;
    const again = printed(b);
    if ('error' in again) { d.store.setDraftState(id, 'applying', 'open'); return again; }
    const text = again.text;
    let next: 'approved' | 'open' = 'open';
    let words = '';
    try {
      const file = target(cwd, b);
      const rel = shown(b);
      const w = writeWorkflow(cwd, d.home, file, text, true, d.redactor?.has);
      if (w.status === 200) { next = 'approved'; words = `Saved to ${rel}.`; }
      else if (w.status === 409) {
        const there = fs.readFileSync(file, 'utf8');
        if (there === text) { next = 'approved'; words = `Already saved at ${rel}.`; }
        else words = `A playbook named ${b.name} already exists in ${path.dirname(file)}. Pick another name.`;
      } else words = (w.body as { error?: string }).error ?? 'Cannot write the file.';
    } catch (e) {
      words = `Approval failed: ${e instanceof Error ? e.message : String(e)}.`;
    }
    d.store.setDraftState(id, 'applying', next, next === 'approved' ? { decidedAt: clock(), words } : { words });
    if (next === 'approved') {
      // The automatic suggestions of the same chat or run are stale now; a draft the user made by hand is never touched.
      const mine = b.from;
      for (const x of d.store.listDrafts(r.store, ['open'])) {
        if (x.id === id || x.by !== 'auto' || x.body.what !== 'workflow') continue;
        const f = x.body.from;
        const chat = 'chat' in mine;
        const same = chat ? 'chat' in f && f.sessionId === mine.sessionId : !('chat' in f) && f.runId === mine.runId;
        if (same) d.store.setDraftState(x.id, 'open', 'discarded', { decidedAt: clock(), words: chat ? 'A playbook from this chat was saved.' : 'A playbook from this run was saved.' });
      }
    }
    return { draft: red(d.store.getDraft(id)!) };
  }
  /** An automatic suggestion: with the switch on, the same decide as Accept writes the file; a refusal leaves it open. Logs the one draft row. */
  async function offer(draft: Draft, body: WorkflowDraft, cwd: string, log?: (type: 'draft', data: DraftRow) => void): Promise<{ draft: Draft }> {
    // The switch is on: the same decide as the Accept button, so the file is written by the same code. A refusal leaves the draft open.
    const saved = readDrafts(d.store).autoSave ? await decide(draft.id, cwd, 'approved') : undefined;
    const done = saved && 'draft' in saved && saved.draft.state === 'approved' ? saved.draft : undefined;
    log?.('draft', { id: draft.id, what: 'workflow', title: draft.title, by: 'auto', ...(done ? { saved: target(cwd, body) } : {}) });
    return { draft: done ?? draft };
  }

  /** Every playbook draft of this store, in every state. */
  const workflowDrafts = (key: StoreKey): Draft[] => d.store.listDrafts(key, ['open', 'applying', 'approved', 'discarded']).filter((x) => x.body.what === 'workflow');

  return {
    async fromChat(o) {
      const auto = o.by === 'auto';
      if (auto && (!d.memory?.on() || !readSetting(d.store, 'memory.draftRuns'))) return undefined;
      const key = await ownChat(o.cwd, o.sessionId);
      if (typeof key !== 'string') return auto ? undefined : key;
      if (auto) {
        const mine = workflowDrafts(key);
        if (d.store.readLog(o.sessionId).some((r) => r.type === 'draft') || mine.some((x) => x.sessionId === o.sessionId)) return undefined;
        const today = mine.filter((x) => x.by === 'auto' && x.body.what === 'workflow' && 'chat' in x.body.from && x.createdAt >= midnight(clock())).length;
        if (today >= readDrafts(d.store).chatPerDay) return undefined;
      }
      const rows = d.store.readLog(o.sessionId).filter((r) => r.seq <= o.upTo);
      const messages = rows.filter((r) => r.seq < o.upTo).flatMap((r): ChatMessage[] => {
        const m = r.data as { role?: unknown; text?: unknown; by?: unknown } | undefined;
        return r.type === 'message' && m?.role === 'user' && !m.by && typeof m.text === 'string' && !m.text.startsWith('/') ? [{ seq: r.seq, text: m.text }] : [];
      });
      if (!messages.length) return auto ? undefined : fail(400, 'This chat has no message of yours to save.');
      const points = rows.filter((r) => r.type === 'point').map((r) => r.data as PointRow);
      const from: ChatFrom = { sessionId: o.sessionId, chat: true, seqs: messages.map((m) => m.seq), upTo: o.upTo, files: [...new Set(points.flatMap((p) => p.files.map((f) => f.path)))], checks: points.flatMap((p) => (p.check ? [p.check] : [])) };
      const def = chatDefaults(messages);
      const stem = def.name || `chat-${o.sessionId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 64).replace(/-+$/, '');
      let name = stem;
      for (let n = 2; fs.existsSync(path.join(o.cwd, '.reins', 'workflows', `${name}.reins.md`)); n++) name = `${stem}-${n}`;
      const body: WorkflowDraft = { what: 'workflow', from, name, scope: 'project', task: def.task, keep: def.keep };
      const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: auto ? 'auto' : 'user', state: 'open', title: name, createdAt: clock(), sessionId: o.sessionId, body });
      d.store.putDraft(draft);
      return auto ? offer(draft, body, o.cwd, o.log) : { draft };
    },

    async fromRun(o) {
      const auto = o.by === 'auto';
      if (auto && (!d.memory?.on() || !readSetting(d.store, 'memory.draftRuns'))) return undefined;
      const run = d.store.loadRun(o.runId);
      if (!run) return auto ? undefined : fail(404, 'That run is no longer stored.');
      if (d.store.sessionOfRun(o.runId) !== o.sessionId) return auto ? undefined : fail(404, 'No such run in this session.');
      if (!isOpen(o.cwd)) return auto ? undefined : fail(400, OPEN_WORDS);
      const session = d.store.getSession(o.sessionId);
      const key = await keyOf(o.cwd);
      if (!session || (await keyOf(session.cwd)) !== key) return auto ? undefined : fail(404, 'No such run in this session.');
      const snap = run.snapshot;
      if (countOpen(key) >= MAX_OPEN) return auto ? undefined : fail(400, `${MAX_OPEN} drafts are waiting. Approve or discard some first.`);
      if (auto &&!(under(run.workflowPath, path.join(d.home, 'runs')) && finished(snap) && snap.commandResults.some((c) => c.exitCode === 0))) return undefined;

      const def = defaults({ workflow: snap.workflow, events: snap.events, all: finished(snap) });
      const stem = def.name || `saved-${o.runId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 40).replace(/-+$/, '');
      let name = stem;
      for (let n = 2; fs.existsSync(path.join(o.cwd, '.reins', 'workflows', `${name}.reins.md`)); n++) name = `${stem}-${n}`;
      const body: WorkflowDraft = { what: 'workflow', from: { sessionId: o.sessionId, runId: o.runId, status: snap.status as Receipt['status'], workflow: snap.workflow.name }, name, scope: 'project', task: def.task, keep: def.keep };
      const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: o.by, state: 'open', title: name, createdAt: clock(), sessionId: o.sessionId, runId: o.runId, body });
      d.store.putDraft(draft);
      return auto ? offer(draft, body, o.cwd, o.log) : { draft };

    },

    async list(cwd) {
      if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
      const all = d.store.listDrafts(await keyOf(cwd), ['open', 'applying', 'approved', 'discarded']).filter((x) => x.body.what === 'workflow');
      const waiting = (x: Draft) => x.state === 'open' || x.state === 'applying';
      const tidy = lastTidy(await keyOf(cwd))?.report;
      return { drafts: red([...all.filter(waiting), ...all.filter((x) => !waiting(x))]), ...(tidy ? { tidy } : {}), ...readDrafts(d.store) };
    },
    async get(id, cwd) {
      const r = await load(id, cwd);
      return isFail(r) ? r : answer(id, cwd);
    },

    async change(id, cwd, patch: DraftPatch) {
      const r = await load(id, cwd);
      if (isFail(r)) return r;
      if (r.state !== 'open') return fail(409, DECIDED);
      const b: WorkflowDraft = { ...r.body };
      const wf = 'chat' in b.from ? undefined : d.store.loadRun(b.from.runId)?.snapshot.workflow;
      if (patch.text !== undefined) {
        if (patch.text.length > MAX_TEXT) return fail(400, `The text is too long (${MAX_TEXT.toLocaleString('en-US')} characters at most).`);
        if (d.redactor?.has(patch.text)) return fail(400, KEY_IN_WORKFLOW);
        b.text = patch.text;
      }
      if (patch.name !== undefined) {
        if (!NAME.test(patch.name)) return fail(400, 'A name has lowercase letters, digits and dashes, and at most 64 characters.');
        b.name = patch.name;
      }
      if (patch.scope !== undefined) {
        if (patch.scope !== 'project' && patch.scope !== 'user') return fail(400, 'The scope is project or user.');
        b.scope = patch.scope;
      }
      if (patch.task !== undefined) {
        if (d.redactor?.has(patch.task)) return fail(400, KEY_IN_WORKFLOW);
        const t = patch.task.trim().slice(0, 200);
        b.task = wf ? safeTask(wf, t) : t;
      }
      if (patch.keep !== undefined) {
        const tops = wf?.steps.map((s) => s.id);
        const seqs = 'chat' in b.from ? b.from.seqs.map(String) : undefined;
        b.keep = tops ? tops.filter((x) => patch.keep!.includes(x)) : seqs ? seqs.filter((x) => patch.keep!.includes(x)) : patch.keep.filter((x) => typeof x === 'string');
      }
      if (b.text !== undefined && (patch.name !== undefined || patch.task !== undefined)) {
        const hand = parseWorkflow(b.text);
        if (!hand.workflow) return fail(400, `Fix the text first: ${firstError(hand.diagnostics) ?? 'it does not parse'}.`);
        b.text = printWorkflow({ ...hand.workflow, name: b.name, task: b.task || undefined });
      }
      if (!d.store.setDraftState(id, 'open', 'open', { body: red(b), title: b.name })) return fail(409, DECIDED);
      return answer(id, cwd);
    },

    decide,

    async tidy(cwd, o) {
      if (!d.memory) return o.auto ? undefined : fail(400, MEMORY_OFF);
      if (!isOpen(cwd)) return o.auto ? undefined : fail(400, OPEN_WORDS);
      const mem = d.memory;
      if (o.auto && (!mem.on() || !readMemory(d.store).curator)) return undefined;
      const key = await keyOf(cwd);
      const running = inflight.get(key);
      if (running) return o.auto ? undefined : running;
      if (o.auto) {
        const good = lastTidy(key)?.goodAt;
        if (d.store.listUsage(key).length === 0 || (good !== undefined && clock() - good < readMemory(d.store).tidyHours * HOUR)) return undefined;
      }
      const pass = (async (): Promise<{ tidy: TidyReport } | DraftFail | undefined> => {
        const r = await mem.tidy(cwd, { auto: o.auto });
        if ('error' in r) return o.auto ? undefined : fail(400, r.error);
        const { report, items } = r;
        // An automatic pass that was skipped keeps the report that is shown and records nothing; a manual one says why.
        if (o.auto && report.skipped) return undefined;
        const goodAt = report.skipped ? lastTidy(key)?.goodAt : report.at;
        d.store.putSetting(tidyKey(key), { report, ...(goodAt !== undefined ? { goodAt } : {}) });
        // Each note is hidden now, as the curator: one ledger row each, which Undo reverses. A failed hide writes no row and does not stop the others.
        for (const x of items) await mem.hide(cwd, x.id, true, { by: 'curator' }).catch(() => undefined);
        return { tidy: report };
      })();
      inflight.set(key, pass);
      try { return await pass; } finally { inflight.delete(key); }
    },

    boot() {
      d.store.resetApplying('Approval was interrupted. Check the result and approve again.');
      d.store.pruneDrafts(clock() - 30 * DAY);
    },
  };
}
