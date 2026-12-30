import { useRef, type JSX, type ReactNode } from 'react';
import type { Cond, Step, Workflow } from '@reins/core';
import { CARD_KINDS, CARD_LABEL, viewOf } from './canvasKinds.js';
import { setAlways, setCond, type CondPath } from './blocks.js';
import { editStep, removeLinks } from './canvas.js';
import { CODE_TAB } from './editorState.js';
import { applyField, applyLinkMax } from './panelEdit.js';
import { applyParam, COND_VIEWS, freshCond, type CondParam } from './condKinds.js';
import { gateOnlyIn, notYetOf, setNotYet, type NotYet } from './checkKind.js';
import { familyOf, members, menuEntries } from './families.js';
import { BudgetFields, PanelField, useDraft, useLine, type SessionModel } from './BlockPanel.js';
import { Dropdown } from './Dropdown.js';
import { NodeWindow } from './NodeWindow.js';
import { Pill } from './Pill.js';
import type { Sess } from './state.js';
import type { PickOption } from './usage.js';
import './inspector.css';

type Edit = (fn: (w: Workflow) => Workflow, o?: { structural?: true; typed?: true }) => boolean | void;
const LOOK = { code: 'code', str: 'pill', num: 'num', pill: 'pill' } as const satisfies Record<CondParam['look'], string>;

/** The members of a kind's family that tell who does it (they carry a `variant`), in served order. */
export const whoChoices = (kind: string): Array<{ kind: string; label: string }> =>
  members(familyOf(kind)).flatMap((v) => (v.node?.variant ? [{ kind: v.kind, label: v.node.variant }] : []));

/** The workflow with step `id` made another member of its family; the same one when the kind is not such a member. */
export function withKind(w: Workflow, id: string, kind: string): Workflow {
  return editStep(w, id, (s) => {
    if (!whoChoices(s.kind).some((c) => c.kind === kind)) return false;
    s.kind = kind as Step['kind'];
  });
}

/** The workflow with the condition at `path` of step `id` made a fresh `t`; the same one when `t` is not served. */
export function withCond(w: Workflow, id: string, path: CondPath, t: string): Workflow {
  const n = freshCond(t);
  return n ? setCond(w, id, path, n) : w;
}

const NOT_YET: Array<{ to: NotYet; label: string }> = [{ to: 'again', label: 'Try again' }, { to: 'path', label: 'Take another path' }, { to: 'pause', label: 'Pause for me' }];

/** The "Not yet" choices of a Check: a `gateOnly` condition offers only a pause. */
export const notYetChoices = (s: Step) => (gateOnlyIn(s.cond) ? NOT_YET.filter((c) => c.to === 'pause') : NOT_YET);

/** Remove the link at `index` of step `id`: a structural edit, so the safety rule applies to it like to every canvas gesture. */
export const removeLinkEdit = (onEdit: Edit, id: string, index: number): void => { onEdit((m) => removeLinks(m, [{ from: id, index }]), { structural: true }); };

/** Make the condition at `path` of step `id` a fresh `t`: a structural edit. */
export const condEdit = (onEdit: Edit, id: string, path: CondPath, t: string): void => { onEdit((m) => withCond(m, id, path, t), { structural: true }); };

/** Change what a Check does when it is not yet true: a structural edit; the note of `setNotYet`, or its refusal, goes to `onNote`. */
export function notYetEdit(onEdit: Edit, onNote: ((m: string) => void) | undefined, id: string, to: NotYet): void {
  let said = '';
  onEdit((m) => {
    const r = setNotYet(m, id, to);
    if ('refused' in r) { said = r.refused; return m; }
    said = r.note;
    return r.w;
  }, { structural: true });
  if (said) onNote?.(said);
}

// One node of a condition (a combined one holds two): its kind as a select, its value as a pill.
// `loops`: the step repeats or branches on this condition, so a condition that only pauses is not offered (the one it already holds stays in the list).
function CondEdit({ id, c, path, rev, onEdit, loops }: { id: string; c: Cond | undefined; path: CondPath; rev: unknown; onEdit: Edit; loops: boolean }): JSX.Element {
  const at = path.length ? ` (${path.join(' ')})` : '';
  const param = c && COND_VIEWS[c.t]?.param;
  const val = param && c ? (c as unknown as Record<string, unknown>)[param.key] : undefined;
  const kids = c ? (['a', 'b'] as const).filter((k) => k in c) : [];
  return (
    <>
      <Dropdown label={`Condition of ${id}${at}`} value={c?.t ?? ''} onChange={(v) => condEdit(onEdit, id, path, v)}
        options={[
          ...(c && !COND_VIEWS[c.t] ? [{ value: c.t, label: c.t }] : []),
          ...Object.entries(COND_VIEWS).filter(([t, k]) => !(loops && k.gateOnly && t !== c?.t)).map(([t, k]) => ({ value: t, label: k.label })),
        ]} />
      {c && param && (
        <Pill label={`Value of ${id} condition${at}`} value={val === undefined ? '' : String(val)} look={LOOK[param.look]} rev={rev}
          valid={(v) => applyParam(c, v) !== undefined}
          commit={(v) => { const n = applyParam(c, v); return n !== undefined && onEdit((m) => setCond(m, id, path, n), { typed: true }) !== false; }} />
      )}
      {kids.map((k) => <CondEdit key={k} id={id} c={(c as unknown as Record<string, Cond | undefined>)[k]} path={[...path, k]} rev={rev} onEdit={onEdit} loops={loops} />)}
    </>
  );
}

function Rules({ w, rev, onEdit }: { w: Workflow; rev: unknown; onEdit: Edit }) {
  const value = w.always.join('\n');
  const ref = useRef<HTMLTextAreaElement>(null);
  const dirty = useRef(false);
  const [v, setV] = useDraft(value, rev, () => document.activeElement === ref.current);
  return (
    <label className="always">Rules
      <textarea ref={ref} rows={Math.max(2, w.always.length + 1)} value={v} onChange={(e) => { dirty.current = true; setV(e.target.value); }}
        onBlur={() => { if (dirty.current && v !== value) onEdit((m) => setAlways(m, v), { typed: true }); else setV(value); dirty.current = false; }} />
    </label>
  );
}

function Max({ value, rev, commit }: { value: string; rev: unknown; commit: (v: string) => void }) {
  const l = useLine(value, rev, commit);
  return <label className="bmax">max<input type="number" min={1} value={l.v} onChange={(e) => l.setV(e.target.value)} onBlur={l.done} onKeyDown={l.onKeyDown} /></label>;
}

function CardRow({ kind, text, rev, commit, remove }: { kind: string; text: string; rev: unknown; commit: (v: string) => void; remove: () => void }) {
  const l = useLine(text, rev, commit);
  return (
    <div className="brow">
      <label>{kind}<input value={l.v} onChange={(e) => l.setV(e.target.value)} onBlur={l.done} onKeyDown={l.onKeyDown} /></label>
      <button aria-label={`Remove ${kind} card`} onClick={remove}>×</button>
    </div>
  );
}

type Props = {
  w: Workflow; rev: unknown; models: PickOption[]; efforts: PickOption[]; sessionModel?: SessionModel; sessionEffort?: SessionModel;
  step?: Step; all?: Step[]; cond?: string; turn?: string;
  onEdit: Edit; onNote?: (m: string) => void; modelPicker?: ReactNode; onEditInText: () => void; onShowInChat?: () => void; onDelete?: () => void;
  /** The session, for the live window of a node the newest run reached; `onStop` is the page's own Stop. */
  sess?: Sess; onStop?: () => void;
};

/** The side panel of the canvas: Start when no `step` is given, else that step. */
export function Inspector(p: Props): JSX.Element {
  return <aside className="bpanel insp" aria-label="Inspector">{p.step ? <StepPart {...p} step={p.step} /> : <StartPart {...p} />}</aside>;
}

function StartPart({ w, rev, modelPicker, onEdit, onEditInText }: Props) {
  const drift = w.drift ? Object.entries(w.drift).map(([k, v]) => `${k} ${v}`).join(', ') : '';
  return (
    <>
      <h3>Start</h3>
      {modelPicker && <label className="bfield">Model{modelPicker}</label>}
      {w.task && <div className="bfield">Task<span className="sx-faint">{w.task}</span></div>}
      {!w.block && <BudgetFields w={w} rev={rev} onEdit={(fn) => onEdit(fn, { typed: true })} />}
      <Rules w={w} rev={rev} onEdit={onEdit} />
      <details className="insp-more">
        <summary>More</summary>
        {w.test && <div className="bfield">Test<code>{w.test}</code></div>}
        {drift && <div className="bfield">Drift<code>{drift}</code></div>}
        {w.autos.length > 0 && <div className="bfield">Whenever: {w.autos.length}<button onClick={onEditInText}>Edit in {CODE_TAB}</button></div>}
      </details>
    </>
  );
}

function StepPart({ w, step, all = [], cond, turn, rev, models, efforts, sessionModel, sessionEffort, sess, onStop, onEdit, onNote, onEditInText, onShowInChat, onDelete }: Props & { step: Step }) {
  const k = viewOf(step.kind);
  const id = step.id;
  const others = all.filter((s) => s.id !== id).map((s) => s.id);
  const change = (fn: (s: Step) => void | boolean, o?: { typed: true }) => onEdit((m) => editStep(m, id, fn), o);
  const incoming = all.flatMap((s) => s.links.filter((l) => l.to === id).map((l) => ({ from: s.id, kind: l.kind })));
  const who = whoChoices(step.kind);
  const cardKind = CARD_KINDS[0];
  const card = cardKind === undefined ? undefined : CARD_LABEL[cardKind];
  const family = familyOf(step.kind);
  return (
    <>
      <h3>{menuEntries().find((e) => e.family === family)?.label ?? k.card?.label ?? step.kind} <span className="faint">{id}</span></h3>
      {onShowInChat && <button onClick={onShowInChat}>Show in Chat</button>}
      {sess && <NodeWindow sess={sess} step={id} {...(onStop ? { onStop } : {})} />}

      {who.length > 1 && who.some((c) => c.kind === step.kind) && (
        <label className="bfield">Who does it
          <Dropdown label="Who does it" value={step.kind} onChange={(v) => onEdit((m) => withKind(m, id, v), { structural: true })}
            options={who.map((c) => ({ value: c.kind, label: c.label }))} />
        </label>
      )}

      {k.fields.map((f) => (
        <PanelField key={`${id}/${f.key}`} f={f} step={step} ids={others} models={models} efforts={efforts} sessionModel={sessionModel} sessionEffort={sessionEffort} rev={rev} {...(sess?.cwd ? { cwd: sess.cwd } : {})}
          onCommit={(v) => change((s) => applyField(s, f.key, v), { typed: true })} />
      ))}

      {k.line.includes('cond') && (
        <div className="bfield">Condition
          <CondEdit id={id} c={step.cond} path={[]} rev={rev} onEdit={onEdit} loops={!!k.group} />
          {cond !== undefined && <code>{cond}</code>}
          <button onClick={onEditInText}>Edit in {CODE_TAB}</button>
        </div>
      )}

      {(() => {
        const cur = notYetOf(w, id);
        return cur && (
          <label className="bfield">Not yet:
            <Dropdown label="Not yet" value={cur} onChange={(v) => notYetEdit(onEdit, onNote, id, v as NotYet)}
              options={notYetChoices(step).map((c) => ({ value: c.to, label: c.label }))} />
          </label>
        );
      })()}

      {k.cards && card && cardKind && (
        <section aria-label={card.section}>
          <h4>{card.section}</h4>
          {step.cards.map((c, i) => (
            <CardRow key={`${id}/${i}`} kind={c.kind} text={c.text} rev={rev}
              commit={(v) => change((s) => { if (!s.cards[i]) return false; s.cards[i].text = v; }, { typed: true })}
              remove={() => change((s) => { s.cards.splice(i, 1); })} />
          ))}
          <button onClick={() => change((s) => { s.cards.push({ kind: cardKind, text: '' }); })}>{card.add}</button>
        </section>
      )}

      {(step.links.length > 0 || incoming.length > 0) && <section aria-label="Links">
        <h4>Links</h4>
        {step.links.map((l, i) => (
          <div className="brow" key={`${id}/${i}/${l.kind}/${l.to}`}>
            <span>{l.kind} → {l.to}</span>
            <Max value={l.max === undefined ? '' : String(l.max)} rev={rev} commit={(v) => change((s) => { if (!s.links[i]) return false; applyLinkMax(s.links[i], v); }, { typed: true })} />
            <button aria-label={`Remove link ${l.kind} to ${l.to}`} onClick={() => removeLinkEdit(onEdit, id, i)}>×</button>
          </div>
        ))}
        {incoming.map((l) => <div className="brow faint" key={`${l.from}/${l.kind}`}>{l.from} → {l.kind} (incoming)</div>)}
      </section>}

      <details className="insp-more">
        <summary>More</summary>
        <h4>What the agent receives</h4>
        <pre className="turn">{turn ?? 'This step sends no turn.'}</pre>
      </details>

      {onDelete && <button className="remove" onClick={onDelete}>Delete</button>}
    </>
  );
}
