import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { JSX } from 'react';
import type { Draft, DraftPatch, WorkflowDraft, WorkflowPreview } from '@reins/server/growth-types.js';
import { get, post, put } from './api.js';
import { KINDS } from './canvasKinds.js';
import { money } from './unknown.js';
import './memory-drafts.css';

export type Reply = { draft: Draft; preview?: WorkflowPreview };
type Form = { name: string; scope: 'project' | 'user'; task: string; keep: string[] };

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NAME_WORDS = 'A name has lowercase letters, digits and dashes, and at most 64 characters.';
export const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A preview step that names a role: the model the role maps to now (none = the chat's model), and the reason. `inputPrice` is dollars per million input tokens. */
type RoleStep = { role?: string; why?: string; model?: { model: string; label: string; inputPrice?: number } };

/** `plan -> claude-opus-5-5`, or `plan -> chat's model` when the role has no model; then the reason. Nothing for a step with no role. */
export function StepRole({ step }: { step: RoleStep }) {
  if (!step.role) return null;
  return <span className="memd-role">{step.role} -&gt; {step.model?.model ?? "chat's model"}{step.why ? ` (why: ${step.why})` : ''}</span>;
}

/** One line of input prices per million tokens, one per model the steps use. Empty when no step has a priced model. */
export function priceLine(steps: RoleStep[]): string {
  const prices = new Map<string, number>();
  for (const s of steps) if (s.model?.inputPrice !== undefined) prices.set(s.model.model, s.model.inputPrice);
  return prices.size ? `Input price per million tokens: ${[...prices].map(([m, p]) => `${m} $${p}`).join(', ')}.` : '';
}

/** "5 min ago": coarse on purpose. */
export function ago(at: number): string {
  const min = Math.floor((Date.now() - at) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.floor(h / 24)} days ago`;
}

export async function decide(cwd: string, id: string, to: 'approved' | 'discarded'): Promise<Draft> {
  return (await post<{ draft: Draft }>(`/api/drafts/${id}/decide`, { cwd, to })).draft;
}

/** What every draft view shares: the reply, where focus goes next (the heading when it opens, the status line after a decision) and the status words. */
export function useFrame(cwd: string, id: string) {
  const [reply, setReply] = useState<Reply>();
  const [lost, setLost] = useState('');
  const [words, setWords] = useState('');
  const [, bump] = useState(0);
  const head = useRef<HTMLHeadingElement>(null);
  const statusEl = useRef<HTMLParagraphElement>(null);
  const to = useRef<'head' | 'status' | undefined>('head');
  useEffect(() => {
    const el = to.current === 'head' ? head.current : to.current === 'status' ? statusEl.current : null;
    if (el) { el.focus(); to.current = undefined; }
  });
  useEffect(() => {
    let live = true;
    get<Reply>(`/api/drafts/${id}?cwd=${encodeURIComponent(cwd)}`).then((r) => { if (live) { setReply(r); setWords(r.draft.words ?? ''); } }, (e) => { if (live) setLost(say(e)); });
    return () => { live = false; };
  }, [cwd, id]);
  return { reply, setReply, lost, words, setWords, head, statusEl, focus: (at: 'head' | 'status') => { to.current = at; bump((n) => n + 1); } };
}

/** Collects changes and sends them 300 ms after the last one; `flush` sends them now and waits for every send still on its way. `send` answers false when it failed. Sends go one after the other. Leaving sends what is waiting; `drop` forgets it. */
export function useAutosave<P extends object>(send: (p: Partial<P>) => Promise<unknown>) {
  const pend = useRef<Partial<P>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flight = useRef<Promise<unknown> | undefined>(undefined);
  const sendRef = useRef(send);
  sendRef.current = send;
  const flush = async (): Promise<unknown> => {
    clearTimeout(timer.current);
    const p = pend.current;
    pend.current = {};
    if (Object.keys(p).length) {
      const run = (flight.current ?? Promise.resolve()).then(() => sendRef.current(p));
      const done = () => { if (flight.current === run) flight.current = undefined; };
      flight.current = run;
      run.then(done, done);
    }
    return flight.current;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => { void flushRef.current(); }, []);
  return {
    flush,
    has: (k: keyof P) => k in pend.current,
    drop: () => { clearTimeout(timer.current); pend.current = {}; },
    add: (p: Partial<P>) => { Object.assign(pend.current, p); clearTimeout(timer.current); timer.current = setTimeout(() => void flushRef.current(), 300); },
  };
}

const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
/** The heading of a draft: a chat draft says what the chat did (spec 9.1). */
export function chatHeading(b: WorkflowDraft): string {
  if (!('chat' in b.from)) return 'Draft playbook';
  const { seqs, files, checks } = b.from;
  return [
    'Draft playbook', 'from a chat', `${seqs.length} ${seqs.length === 1 ? 'message' : 'messages'}`,
    files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} changed` : '',
    checks.length ? (checks.every((c) => c.passed) ? 'check passed' : 'check failed') : '',
  ].filter(Boolean).join(' . ');
}
const source = (d: Draft, p: WorkflowPreview | undefined) => {
  const b = d.body as WorkflowDraft;
  if ('chat' in b.from) return ago(d.createdAt);
  const s = p?.source;
  const head = `from run ${b.from.runId.slice(0, 8)}`;
  if (!s) return `${head}, no longer stored, ${ago(d.createdAt)}`;
  return [head, s.status, `${s.turns} ${s.turns === 1 ? 'turn' : 'turns'}`, mmss(s.ms), `${money(s.usd)}${s.unpriced ? ' and unpriced turns' : ''}`, ago(d.createdAt)].join(', ');
};

/** The folder name in bold and what follows it; the full path is the title. */
function Where({ target }: { target: string }): JSX.Element {
  const parts = target.split(/[\\/]/);
  const at = parts.lastIndexOf('.reins');
  const from = at > 0 ? at - 1 : Math.max(parts.length - 3, 0);
  return <span className="memd-path" title={target}>{'...'}/{parts[from] ? <strong>{parts[from]}</strong> : null}/{parts.slice(from + 1).join('/')}</span>;
}

/** One workflow draft (spec 6.3). Every change is sent 300 ms after typing stops; a reply never replaces the value of the input that has focus. */
export function DraftPlaybook({ cwd, id, onLeave, onChanged, onOpenPlaybook }: {
  cwd: string; id: string; onLeave: (how: 'back' | 'discarded') => void; onChanged: () => void; onOpenPlaybook?: (path: string) => void;
}): JSX.Element {
  const f = useFrame(cwd, id);
  const body = f.reply?.draft.body.what === 'workflow' ? f.reply.draft.body : undefined;
  const state = f.reply?.draft.state;
  const pre = f.reply?.preview;
  const open = state === 'open';
  const [form, setForm] = useState<Form>();
  const [hand, setHand] = useState<string>();
  const nameEl = useRef<HTMLInputElement>(null);
  const taskEl = useRef<HTMLInputElement>(null);
  const editBtn = useRef<HTMLButtonElement>(null);
  const toEdit = useRef(false);
  const sent = useRef(0);
  useEffect(() => { if (body && !form) setForm({ name: body.name, scope: body.scope, task: body.task, keep: body.keep }); }, [body]);
  useEffect(() => { if (toEdit.current && editBtn.current) { editBtn.current.focus(); toEdit.current = false; } });

  const auto = useAutosave<DraftPatch>(async (p) => {
    const patch = { ...p };
    if (patch.name !== undefined && !NAME.test(patch.name)) delete patch.name;
    if (Object.keys(patch).length === 0) return undefined;
    const mine = ++sent.current;
    try {
      const r = await put<Reply>(`/api/drafts/${id}`, { cwd, ...patch });
      if (mine === sent.current) {
        f.setReply(r);
        const b = r.draft.body as WorkflowDraft;
        const held = (el: HTMLElement | null) => el !== null && el === document.activeElement;
        setForm((cur) => cur && { ...cur, name: held(nameEl.current) || auto.has('name') ? cur.name : b.name, task: held(taskEl.current) || auto.has('task') ? cur.task : b.task });
      }
      return r.preview ?? true;
    } catch (e) { f.setWords(say(e)); return false; }
  });
  const edit = (p: Partial<Form>) => { setForm({ ...form!, ...p }); auto.add(p); };
  const leave = (how: 'back' | 'discarded') => { void auto.flush().then(() => onLeave(how)); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); leave('back'); } };

  const saveText = async () => {
    if (hand === undefined) return;
    if ((await auto.flush()) === false) return;
    const mine = ++sent.current;
    try {
      const r = await put<Reply>(`/api/drafts/${id}`, { cwd, text: hand });
      if (mine === sent.current) f.setReply(r);
      toEdit.current = true;
      setHand(undefined);
    } catch (e) { f.setWords(say(e)); }
  };
  const approve = async () => {
    const flushed = await auto.flush();
    if (flushed === false) return;
    f.focus('status');
    const latest = flushed === undefined || flushed === true ? pre : (flushed as WorkflowPreview);
    const bad = latest?.diagnostics.find((d) => d.severity === 'error');
    if (bad) { f.setWords(`Fix the errors first: ${bad.message}.`); return; }
    try {
      const d = await decide(cwd, id, 'approved');
      f.setReply((r) => r && { ...r, draft: d });
      f.setWords(d.words ?? '');
      onChanged();
    } catch (e) { f.setWords(say(e)); }
  };
  const discard = async () => {
    auto.drop();
    try { await decide(cwd, id, 'discarded'); onChanged(); onLeave('discarded'); } catch (e) { f.focus('status'); f.setWords(say(e)); }
  };

  const byHand = body?.text !== undefined;
  const nameBad = form !== undefined && !NAME.test(form.name);
  const face = (kind: string) => KINDS[kind as keyof typeof KINDS]?.card?.label ?? kind;
  // the name is set in its own field: its changed line is not a change the user made
  const shown = (pre?.lines ?? []).filter((l, i) => !(l.op !== '=' && i < 12 && l.line.startsWith('name: ')));
  const blocker = pre?.diagnostics.find((d) => d.severity === 'error');
  const diffBlock = (
    <>
      <p className="memd-sub">{pre?.chat ? 'What the new playbook says' : 'Changes from the run'}</p>
      <div role="group" aria-label="Changes" className="memd-diff">
        {shown.map((l, i) => <div key={i} data-op={l.op}>{`${l.op === '=' ? ' ' : l.op} ${l.line}`}</div>)}
      </div>
    </>
  );
  const tooLong =pre !== undefined && pre.lines.length > 2000 && pre.lines.every((l) => l.op === '+');
  return (
    <div className="memd-draft" onKeyDown={esc}>
      <h3 ref={f.head} tabIndex={-1}>{body ? chatHeading(body) : 'Draft playbook'}</h3>
      {f.lost !== '' && <p role="alert" className="bad">{f.lost}</p>}
      {f.reply && body && form && (
        <>
          <p className="memd-meta">{source(f.reply.draft, pre)}</p>
          <label className="memp-field">Name
            <input ref={nameEl} value={form.name} readOnly={!open} maxLength={64} aria-invalid={nameBad} onChange={(e) => edit({ name: e.target.value })} />
          </label>
          {nameBad && <p className="bad">{NAME_WORDS}</p>}
          <div role="radiogroup" aria-label="Save to" className="memd-scope">
            <span>Save to</span>
            <label><input type="radio" name={`scope-${id}`} checked={form.scope === 'project'} disabled={!open} onChange={() => edit({ scope: 'project' })} /> this project</label>
            <label><input type="radio" name={`scope-${id}`} checked={form.scope === 'user'} disabled={!open} onChange={() => edit({ scope: 'user' })} /> all my projects</label>
          </div>
          {pre && <p className="memd-target"><span className="memd-label">Saves to</span><Where target={pre.target} /></p>}
          <label className="memp-field">Task
            <input ref={taskEl} value={form.task} readOnly={!open} maxLength={200} onChange={(e) => edit({ task: e.target.value })} />
          </label>
          {pre && pre.steps.length > 0 && (
            <>
              <p className="memd-sub">Steps</p>
              <ul aria-label="Steps" className="memd-steps">
                {pre.steps.map((s) => {
                  const words = `${face(s.kind)} ${s.title ?? s.id}`.trim();
                  const ran = pre.chat ? '' : s.ran ? `ran${s.passed + s.failed > 0 ? `, passed ${s.passed}, failed ${s.failed}` : ''}` : 'not reached';
                  return (
                    <li key={s.id} className={`memd-step${s.depth > 0 ? ' sub' : ''}`} style={{ paddingLeft: s.depth * 18 }}>
                      {s.depth === 0
                        ? <label><input type="checkbox" checked={form.keep.includes(s.id)} disabled={!open || byHand} onChange={(e) => edit({ keep: e.target.checked ? [...form.keep, s.id] : form.keep.filter((k) => k !== s.id) })} /> {words}</label>
                        : <span>{words}</span>}
                      <StepRole step={s as RoleStep} />
                      <span className="memd-ran">{ran}</span>
                    </li>
                  );
                })}
              </ul>
              {priceLine(pre.steps as RoleStep[]) && <p className="memd-sub">{priceLine(pre.steps as RoleStep[])}</p>}
              {byHand && <p className="memd-sub">Edited by hand: the ticks no longer change the text.</p>}
            </>
          )}
          {hand !== undefined ? (
            <textarea
              aria-label="Draft text" className="memd-text" autoFocus spellCheck={false} value={hand} onChange={(e) => setHand(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); toEdit.current = true; setHand(undefined); } }}
            />
          ) : pre && (
            tooLong ? <p className="memd-sub">Too long to compare.</p> : (
              pre.chat ? <details><summary>The playbook file</summary>{diffBlock}</details> : diffBlock

            )
          )}
          {pre && pre.diagnostics.length > 0 && (
            <ul aria-label="Problems" className="memd-problems">
              {pre.diagnostics.map((d, i) => <li key={i}>{`${d.severity}: ${d.message} (line ${d.pos.line})`}</li>)}
            </ul>
          )}
          <div className="memd-actions">
            {open && hand === undefined && <button type="button" ref={editBtn} onClick={() => setHand(pre?.text ?? '')}>Edit text</button>}
            {hand !== undefined && <button type="button" onClick={() => void saveText()}>Save text</button>}
            {hand !== undefined && <button type="button" onClick={() => { toEdit.current = true; setHand(undefined); }}>Cancel</button>}
            <span className="memd-grow" />
            {state === 'approved' && pre && onOpenPlaybook && <button type="button" onClick={() => onOpenPlaybook(pre.target)}>Open in editor</button>}
            {open && blocker && hand === undefined && <span className="bad memd-why">{`Fix the errors first: ${blocker.message}.`}</span>}
            {open && <button type="button" disabled={nameBad || hand !== undefined} {...(blocker ? { 'aria-disabled': true } : {})} onClick={() => void approve()}>Approve</button>}
            {open && <button type="button" onClick={() => void discard()}>Discard</button>}
          </div>
          <p role="status" tabIndex={-1} ref={f.statusEl} className="memd-status">{f.words}</p>
        </>
      )}
    </div>
  );
}
