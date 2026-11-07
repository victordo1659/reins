import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseWorkflow, printWorkflow, type Diagnostic, type Receipt, type RunSnapshot } from '@reins/core';
import { chatDefaults, chatDraftText, type ChatMessage } from './chat-draft.js';
import { folderKey, type ChatFrom, type Draft, type DraftFail, type DraftPatch, type Drafts, type GrowthMemory, type StoreKey, type TidyReport, type WorkflowDraft, type WorkflowPreview } from './growth-types.js';
import { loadWorkflowText } from './run-cli.js';
import { defaults, draftFromRun, lineDiff, safeTask } from './run-draft.js';
import type { PointRow, ProjectCheck } from './safety-types.js';
import { KEY_IN_WORKFLOW, type Redactor } from './secrets.js';
import { under } from './session.js';
import { readMemory, readSetting } from './settings.js';
import type { Store } from './store.js';
import { writeWorkflow } from './workflow-files.js';

const finished = (s: RunSnapshot): boolean => s.status === 'done';

/** W5: the two drafts made from a plain chat (spec 9.1, 9.2). `Drafts` is growth-types.ts; the server reads these through the returned type. */
export interface ChatDrafts {
  fromChat(o: { cwd: string; sessionId: string; upTo: number }): Promise<{ draft: Draft } | DraftFail>;
  noteFrom(o: { cwd: string; sessionId: string; upTo: number }): Promise<{ draft: Draft } | DraftFail>;
}

const DAY = 86_400_000;
const MAX_TEXT = 100_000;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OPEN_WORDS = 'cwd must be the folder of an open session.';
const DECIDED = 'This draft was already decided.';
const MEMORY_OFF = 'Memory is off. Turn it on in Settings.';
const GONE = 'That run is no longer stored. Edit the text to keep this draft.';
const KEY_IN_NOTE = 'That text holds a saved key, so it was not saved.';
const KEY_NOT_PROPOSED = 'That text holds a saved key, so it was not proposed.';
const TOO_MANY_NOTES = 'Too many notes are waiting for the user. Ask them to look at Drafts.';
const MAX_OPEN = 20;
const MAX_AGENT = 10;
const HOUR = 3_600_000;

const fail = (code: DraftFail['code'], error: string): DraftFail => ({ error, code });
const isFail = (r: unknown): r is DraftFail => typeof r === 'object' && r !== null && 'error' in r;
const firstError = (ds: Diagnostic[]): string | undefined => ds.find((x) => x.severity === 'error')?.message;

export function createDrafts(d: { store: Store; home: string; redactor?: Redactor; memory?: GrowthMemory; installed?: () => boolean; openCwds: () => string[]; clock?: () => number }): Drafts & ChatDrafts {
  const clock = d.clock ?? Date.now;
  const red = <T>(v: T): T => (d.redactor ? d.redactor.redactJson(v) : v);
  const isOpen = (cwd: string) => d.openCwds().some((c) => folderKey(c) === folderKey(cwd));
  // The Remember tool needs memory on and a memory mod to take the note.
  const noteReady = (): boolean => !!d.memory?.on() && (d.installed?.() ?? true);
  const keyOf = async (cwd: string): Promise<StoreKey> => (d.memory ? d.memory.storeOf(cwd) : folderKey(cwd));
  const target = (cwd: string, b: WorkflowDraft) => (b.scope === 'user' ? path.join(d.home, 'workflows', `${b.name}.reins.md`) : path.join(cwd, '.reins', 'workflows', `${b.name}.reins.md`));
  const shown = (b: WorkflowDraft) => `${b.scope === 'user' ? '~/' : ''}.reins/workflows/${b.name}.reins.md`;

  const inflight = new Map<StoreKey, Promise<{ tidy: TidyReport; draft?: Draft } | DraftFail | undefined>>();
  const tidyKey = (key: StoreKey) => `growth.tidy.${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
  const lastTidy = (key: StoreKey) => d.store.getSetting(tidyKey(key)) as { report: TidyReport; goodAt?: number } | undefined;

  /** The draft of this store, for an open folder; else the refusal. */
  async function load(id: string, cwd: string): Promise<Draft | DraftFail> {
    if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
    const draft = d.store.getDraft(id);
    if (!draft || draft.store !== (await keyOf(cwd))) return fail(404, 'No such draft.');
    return draft;
  }

  /** The store key for a chat of an open folder in this store, or the refusal (the W4 checks of fromRun). */
  async function ownChat(cwd: string, sessionId: string): Promise<StoreKey | DraftFail> {
    if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
    const key = await keyOf(cwd);
    const session = d.store.getSession(sessionId);
    if (!session || (await keyOf(session.cwd)) !== key) return fail(404, 'No such chat in this folder.');
    if (d.store.countDrafts(key) >= MAX_OPEN) return fail(400, `${MAX_OPEN} drafts are waiting. Approve or discard some first.`);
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
    if (!draft) return fail(404, 'No such draft.');
    return draft.body.what === 'workflow' ? { draft: red(draft), preview: preview(draft.body, cwd) } : { draft: red(draft) };
  };

  return {
    noteOn: () => noteReady(),

    async fromChat(o) {
      const key = await ownChat(o.cwd, o.sessionId);
      if (typeof key !== 'string') return key;
      const rows = d.store.readLog(o.sessionId).filter((r) => r.seq <= o.upTo);
      const messages = rows.filter((r) => r.seq < o.upTo).flatMap((r): ChatMessage[] => {
        const m = r.data as { role?: unknown; text?: unknown; by?: unknown } | undefined;
        return r.type === 'message' && m?.role === 'user' && !m.by && typeof m.text === 'string' && !m.text.startsWith('/') ? [{ seq: r.seq, text: m.text }] : [];
      });
      if (!messages.length) return fail(400, 'This chat has no message of yours to save.');
      const points = rows.filter((r) => r.type === 'point').map((r) => r.data as PointRow);
      const from: ChatFrom = { sessionId: o.sessionId, chat: true, seqs: messages.map((m) => m.seq), upTo: o.upTo, files: [...new Set(points.flatMap((p) => p.files.map((f) => f.path)))], checks: points.flatMap((p) => (p.check ? [p.check] : [])) };
      const def = chatDefaults(messages);
      const stem = def.name || `chat-${o.sessionId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 64).replace(/-+$/, '');
      let name = stem;
      for (let n = 2; fs.existsSync(path.join(o.cwd, '.reins', 'workflows', `${name}.reins.md`)); n++) name = `${stem}-${n}`;
      const body: WorkflowDraft = { what: 'workflow', from, name, scope: 'project', task: def.task, keep: def.keep };
      const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: 'user', state: 'open', title: name, createdAt: clock(), sessionId: o.sessionId, body });
      d.store.putDraft(draft);
      return { draft };
    },

    async noteFrom(o) {
      const key = await ownChat(o.cwd, o.sessionId);
      if (typeof key !== 'string') return key;
      if (!d.memory?.on()) return fail(400, MEMORY_OFF);
      const answers = d.store.readLog(o.sessionId).filter((r) => r.seq < o.upTo && r.type === 'turn_ended').map((r) => (r.data as { text?: unknown } | undefined)?.text);
      const last = answers.reverse().find((t): t is string => typeof t === 'string' && t.trim() !== '');
      if (last === undefined) return fail(400, 'This job has no answer to remember.');
      const text = (last.trim().split(/\r?\n\s*\r?\n/).pop() ?? '').trim().slice(0, 2_000);
      const title = (text.split(/\r?\n/)[0] ?? '').trim().slice(0, 200);
      if (d.redactor?.has(title) || d.redactor?.has(text)) return fail(400, KEY_IN_NOTE);
      const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: 'user', state: 'open', title, createdAt: clock(), sessionId: o.sessionId, body: { what: 'note', title, text } });
      d.store.putDraft(draft);
      return { draft };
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
      if (d.store.countDrafts(key) >= MAX_OPEN) return auto ? undefined : fail(400, `${MAX_OPEN} drafts are waiting. Approve or discard some first.`);
      if (auto &&!(under(run.workflowPath, path.join(d.home, 'runs')) && finished(snap) && snap.commandResults.some((c) => c.exitCode === 0))) return undefined;

      const def = defaults({ workflow: snap.workflow, events: snap.events, all: finished(snap) });
      const stem = def.name || `saved-${o.runId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 40).replace(/-+$/, '');
      let name = stem;
      for (let n = 2; fs.existsSync(path.join(o.cwd, '.reins', 'workflows', `${name}.reins.md`)); n++) name = `${stem}-${n}`;
      const body: WorkflowDraft = { what: 'workflow', from: { sessionId: o.sessionId, runId: o.runId, status: snap.status as Receipt['status'], workflow: snap.workflow.name }, name, scope: 'project', task: def.task, keep: def.keep };
      const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: o.by, state: 'open', title: name, createdAt: clock(), sessionId: o.sessionId, runId: o.runId, body });
      d.store.putDraft(draft);
      if (auto) o.log?.('draft', { id: draft.id, what: 'workflow', title: draft.title, by: 'auto' });
      return { draft };
    },

    async list(cwd) {
      if (!isOpen(cwd)) return fail(400, OPEN_WORDS);
      const all = d.store.listDrafts(await keyOf(cwd), ['open', 'applying', 'approved', 'discarded']);
      const waiting = (x: Draft) => x.state === 'open' || x.state === 'applying';
      const tidy = lastTidy(await keyOf(cwd))?.report;
      return { drafts: red([...all.filter(waiting), ...all.filter((x) => !waiting(x))]), ...(tidy ? { tidy } : {}) };
    },

    async get(id, cwd) {
      const r = await load(id, cwd);
      return isFail(r) ? r : answer(id, cwd);
    },

    async change(id, cwd, patch: DraftPatch) {
      const r = await load(id, cwd);
      if (isFail(r)) return r;
      if (r.state !== 'open') return fail(409, DECIDED);
      if (r.body.what === 'note') {
        const n = { ...r.body };
        if (patch.title !== undefined) {
          const t = patch.title.trim();
          if (t.length < 1 || t.length > 200) return fail(400, 'A title has 1 to 200 characters.');
          if (d.redactor?.has(t)) return fail(400, KEY_IN_NOTE);
          n.title = t;
        }
        if (patch.text !== undefined) {
          const t = patch.text.trim();
          if (t.length < 1 || t.length > 8_000) return fail(400, 'The text has 1 to 8,000 characters.');
          if (d.redactor?.has(t)) return fail(400, KEY_IN_NOTE);
          n.text = t;
        }
        if (!d.store.setDraftState(id, 'open', 'open', { body: red(n), title: n.title })) return fail(409, DECIDED);
        return answer(id, cwd);
      }
      if (r.body.what === 'hide') {
        const h = { ...r.body };
        if (patch.picks !== undefined) h.items = h.items.map((x) => ({ ...x, pick: patch.picks!.includes(x.id) }));
        if (!d.store.setDraftState(id, 'open', 'open', { body: h })) return fail(409, DECIDED);
        return answer(id, cwd);
      }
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

    async decide(id, cwd, to) {
      const r = await load(id, cwd);
      if (isFail(r)) return r;
      if (r.state !== 'open') return fail(409, DECIDED);
      if (r.body.what !== 'workflow' && !d.memory?.on()) return fail(400, MEMORY_OFF);
      // The text a workflow approve writes, or the words that refuse it.
      const printed = (b: WorkflowDraft): { text: string } | DraftFail => {
        const p = preview(b, cwd);
        const bad = firstError(p.diagnostics);
        return bad !== undefined ? fail(400, `Fix the errors first: ${bad}.`) : { text: p.text };
      };
      if (r.body.what === 'workflow' && to === 'approved') {
        const first = printed(r.body);
        if ('error' in first) return first;
      }
      if (to === 'discarded') {
        if (!d.store.setDraftState(id, 'open', 'discarded', { decidedAt: clock() })) return fail(409, DECIDED);
        if (r.body.what === 'hide') await d.memory!.keepUsage(cwd, r.body.items.map((x) => x.id)).catch(() => undefined);
        return { draft: red(d.store.getDraft(id)!) };
      }

      if (!d.store.setDraftState(id, 'open', 'applying')) return fail(409, DECIDED);
      // A change may have landed since the read: the body that is applied is the one stored now.
      const b = d.store.getDraft(id)!.body;
      let text = '';
      if (b.what === 'workflow') {
        const again = printed(b);
        if ('error' in again) { d.store.setDraftState(id, 'applying', 'open'); return again; }
        text = again.text;
      }
      let next: 'approved' | 'open' = 'open';
      let words = '';
      try {
        if (b.what === 'workflow') {
          const file = target(cwd, b);
          const rel = shown(b);
          const w = writeWorkflow(cwd, d.home, file, text, true, d.redactor?.has);
          if (w.status === 200) { next = 'approved'; words = `Saved to ${rel}.`; }
          else if (w.status === 409) {
            const there = fs.readFileSync(file, 'utf8');
            if (there === text) { next = 'approved'; words = `Already saved at ${rel}.`; }
            else words = `A playbook named ${b.name} already exists in ${path.dirname(file)}. Pick another name.`;
          } else words = (w.body as { error?: string }).error ?? 'Cannot write the file.';
        } else if (b.what === 'note') {
          const w = await d.memory!.remember(cwd, { purpose: 'note', title: b.title, text: b.text, inferred: r.by !== 'user', by: { session: r.sessionId ?? '', ...(b.agent ? { agent: b.agent } : {}) } }, { by: 'draft', draftId: id });
          if ('id' in w) { next = 'approved'; words = 'Saved to memory.'; }
          else words = 'skipped' in w ? w.skipped : w.error;
        } else {
          const mem = d.memory!;
          const picked = b.items.filter((x) => x.pick);
          const left = b.items.filter((x) => !x.pick).map((x) => x.id);
          const bad: string[] = [];
          for (const x of picked) {
            const why = await mem.hide(cwd, x.id, true, { by: 'curator', draftId: id }).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
            if (why !== undefined) bad.push(`${x.title}: ${why}`);
          }
          if (left.length) await mem.keepUsage(cwd, left).catch(() => undefined);
          next = 'approved';
          const n = picked.length - bad.length;
          words = bad.length ? `Hid ${n} of ${picked.length}. Not hidden: ${bad.join('; ')}` : n === 0 ? 'Nothing was hidden.' : `Hid ${n} ${n === 1 ? 'note' : 'notes'}.`;
        }
      } catch (e) {
        words = `Approval failed: ${e instanceof Error ? e.message : String(e)}.`;
      }
      d.store.setDraftState(id, 'applying', next, next === 'approved' ? { decidedAt: clock(), words } : { words });
      return { draft: red(d.store.getDraft(id)!) };
    },

    async proposeNote(o) {
      const no = (words: string) => ({ words, isError: true as const });
      try {
        if (!noteReady()) return no('Memory is off.');
        const title = o.title.trim();
        const text = o.text.trim();
        if (title.length < 1 || title.length > 200) return no('A title has 1 to 200 characters.');
        if (text.length < 1 || text.length > 2_000) return no('A note has 1 to 2,000 characters.');
        if (d.redactor?.has(o.title) || d.redactor?.has(o.text)) return no(KEY_NOT_PROPOSED);
        const key = await keyOf(o.cwd);
        // the count and the insert below have no await between them: two parallel calls cannot both pass at 9
        if (d.store.countDrafts(key) >= MAX_OPEN || d.store.countDrafts(key, 'agent') >= MAX_AGENT) return no(TOO_MANY_NOTES);
        const body = { what: 'note' as const, title, text, ...(o.agent ? { agent: o.agent } : {}) };
        const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd: o.cwd, by: 'agent', state: 'open', title, createdAt: clock(), sessionId: o.sessionId, body });
        d.store.putDraft(draft);
        o.log('draft', { id: draft.id, what: 'note', title: draft.title, by: 'agent', ...(o.agent ? { agent: o.agent } : {}) });
        return { words: `Proposed as a draft (${draft.id}). The user will review it.` };
      } catch (e) {
        return no(`Could not propose the note: ${e instanceof Error ? e.message : String(e)}.`);
      }
    },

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
      const pass = (async (): Promise<{ tidy: TidyReport; draft?: Draft } | DraftFail | undefined> => {
        const r = await mem.tidy(cwd, { auto: o.auto });
        if ('error' in r) return o.auto ? undefined : fail(400, r.error);
        const { report, items } = r;
        // An automatic pass that was skipped keeps the report that is shown and records nothing; a manual one says why.
        if (o.auto && report.skipped) return undefined;
        const goodAt = report.skipped ? lastTidy(key)?.goodAt : report.at;
        d.store.putSetting(tidyKey(key), { report, ...(goodAt !== undefined ? { goodAt } : {}) });
        if (!items.length) return { tidy: report };
        for (const old of d.store.listDrafts(key, ['open'])) {
          if (old.body.what === 'hide') d.store.setDraftState(old.id, 'open', 'discarded', { decidedAt: clock(), words: 'Replaced by a newer tidy pass.' });
        }
        if (d.store.countDrafts(key) >= MAX_OPEN) return { tidy: report };
        const title = `Hide ${items.length} ${items.length === 1 ? 'note' : 'notes'} not used lately`;
        const draft: Draft = red({ id: `d_${randomBytes(4).toString('hex')}`, store: key, cwd, by: 'curator', state: 'open', title, createdAt: clock(), body: { what: 'hide', items, report } });
        d.store.putDraft(draft);
        return { tidy: report, draft };
      })();
      inflight.set(key, pass);
      try { return await pass; } finally { inflight.delete(key); }
    },

    boot() {      d.store.resetApplying('Approval was interrupted. Check the result and approve again.');
      d.store.pruneDrafts(clock() - 30 * DAY);
    },
  };
}
