import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Diagnostic, StepKind, Workflow } from '@reins/core';
import type { TemplateInfo } from '@reins/server/safety-types.js';
import { addStep, newId } from './blocks.js';
import { deleteKeeping } from './checkKind.js';
import { stepHook } from './commandBar.js';
import { FULL, pruneLayout, removeLoose, STATE_MAX, stateBytes } from './arrange.js';
import { stepIds, stepKey, withoutNested, type Key } from './selection.js';
import { ApiError, deletePlaybook, get, post, put } from './api.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { stopSession } from './RunLine.js';
import { TimingCtx } from './timeChips.js';
import { CODE_TAB, restoreFile, restoreStep, skipPreview, type CanvasView, type EditorState, type Got, type Layout, type Tab } from './editorState.js';
import { headingColour, highlight, lineOffset } from './highlight.js';
import { emptyHistory, push, redo, undo } from './history.js';
import type { Sess } from './state.js';
import { firstRowOf, PHASE, sameSteps, type RunView } from './runState.js';
import type { Actions } from './rows.js';
import { Dropdown } from './Dropdown.js';
import { Inspector } from './Inspector.js';
import { usePanel } from './panels.js';
import { InspectorGrip } from './Grip.js';
import { blocked, newErrors, newWarnings } from './safety.js';
import { flatSteps } from './canvas.js';
import { Canvas } from './CanvasView.js';
import { DiscCtx, RoleModelCtx } from './NodeFace.js';
import { modelWords, useRoleData } from './settings/roles.js';
import { endedLine, lineStates, scopeGroups } from './playbookShell.js';
import { Icon } from './icons.js';
import { ShareButton, shareName } from './ShareWorkflow.js';
import { ENDED, StatusCtx } from './StepChips.js';
import { asked } from './liveLog.js';
import { EARLIER } from './FeedView.js';
import { DraftPlaybook } from './DraftPlaybook.js';
import { SuggestedPlaybooks } from './SuggestedPlaybooks.js';

interface Listed { path: string; name: string; scope: 'project' | 'user'; diagnostics: Diagnostic[]; /** A skill folder's playbook: the skill's steps run, saved by Reins only for a home skill. */ skill?: true }

/** The name in the playbook list; a skill folder's playbook has a small tag. */
export const WorkflowName = ({ w }: { w: Listed }) => (
  <><span className="sx-wfname" title={w.name}>{w.name}</span>{w.skill && <small className="hint"> runs steps</small>}{w.diagnostics.some((d) => d.severity === 'error') && <span className="bad"> ●</span>}</>
);
interface Step { id: string; kind: string; title?: string; depth: number; cond?: string }
interface Preview {
  diagnostics: Diagnostic[]; steps: Step[]; turn?: string; name?: string;
  workflow?: Workflow; reformats?: boolean; text?: string;
  for?: string; // the text this preview was made for
}

export type EditOpts = { lay?: (l: Layout) => Layout; then?: (applied: boolean) => void; structural?: true; typed?: true };

/** The templates New playbook offers: all of them, Blank (order 0) first. A broken one is listed and cannot be picked. */
export const templateChoices = (list: TemplateInfo[]): Array<{ id: string; label: string; title: string; disabled: boolean }> =>
  [...list].sort((a, b) => a.order - b.order).map((t) => ({ id: t.id, label: t.label, title: t.broken ?? t.description, disabled: t.broken !== undefined }));
export const templateUrl = (id: string, name: string): string => `/api/templates/${encodeURIComponent(id)}?name=${encodeURIComponent(name)}`;
const BLANK = 'template-blank';
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const WAIT = 'Still applying the last change. Try again.';
// the panel's Delete button goes away with the block, so the focus goes back to the workspace
const toWorkspace = (ok: boolean) => { if (ok) document.querySelector<HTMLElement>('.sx-view')?.focus({ preventScroll: true }); };

/** Saves with the text the editor opened (`was`). When the server says the file changed since (409), `ask` decides: yes writes over it, no leaves it. False: not saved. */
export async function saveOver(send: (was?: string) => Promise<unknown>, was: string, ask: () => boolean): Promise<boolean> {
  try {
    await send(was);
    return true;
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 409)) throw e;
  }
  if (!ask()) return false;
  await send();
  return true;
}

/** The one button that hides the Playbook's inspector. It sits beside the panel, not in it, so it stays when the panel is hidden. */
export function InspectorToggle() {
  const [open, toggle] = usePanel('inspector');
  return (
    <button className="ibtn ptoggle" aria-label={open ? 'Hide inspector' : 'Show inspector'} aria-expanded={open} title={open ? 'Hide inspector' : 'Show inspector'} onClick={toggle}>
      <svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M14.5 5v14" /></svg>
    </button>
  );
}

export function TextTab({ slot, problems = null, view, onView, sess, models, efforts, sessionModel, sessionEffort, run, act, restore, onState, onDirty, reveal, onRevealed, onChat, starting, following, setFollowing, dismissed, onDismiss, modelPicker, draft }: {
  slot: HTMLElement | null; // the Playbooks sidebar: the list of playbooks is drawn into it
  problems?: HTMLElement | null; // the status bar's place for the problem count
  view: Exclude<Tab, 'chat'>; onView: (t: Exclude<Tab, 'chat'>) => void;
  sess: Sess; models: Array<{ id: string; label: string }>; efforts: Array<{ id: string; label: string }>; sessionModel?: { id: string; label: string }; sessionEffort?: { id: string; label: string }; run: RunView; act: Actions; restore?: EditorState; onState: (patch: Partial<EditorState>) => void; onDirty: (dirty: boolean) => void;
  reveal?: { runId: string; id: string; n: number }; onRevealed: () => void; onChat: (step?: string) => void;
  starting?: string; following: boolean; setFollowing(on: boolean): void; // Chat holds both: the words of a Run in flight or refused, and Follow, so neither is lost on a trip to Chat to answer
  dismissed?: string; onDismiss(runId?: string): void;
  modelPicker?: ReactNode; // Chat's own model picker, drawn as the first row of Start's panel
  draft?: { id: string; n: number }; // a draft to show in the editor over this tab; `n` changes on every ask
}) {
  const base = `/api/sessions/${sess.id}`;
  const roles = useRoleData();
  const roleModel = useCallback((r: string) => (roles.map[r] ? modelWords(roles.map[r]!, roles.providers) : undefined), [roles.map, roles.providers]);
  const [draftId, setDraftId] = useState<string | undefined>(draft?.id);
  const [tick, setTick] = useState(0); // a draft changed: the rail's suggestions read again
  useEffect(() => { if (draft) setDraftId(draft.id); }, [draft?.id, draft?.n]);
  const [list, setList] = useState<Listed[]>([]);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [prev, setPrev] = useState<Preview | null>(null);
  const [stepId, setStepId] = useState<string | undefined>();
  const [lay, setLay] = useState<Layout>({});
  const [sels, setSels] = useState<Set<Key>>(new Set());
  const [titleSel, setTitleSel] = useState(false); // the stack's title is selected: its panel (task, budget, always) shows
  // the selection follows the primary step; a multi-selection survives edits, minus steps that no longer exist
  useEffect(() => {
    const ids = new Set(prev?.workflow ? flatSteps(prev.workflow.steps).map((s) => s.id) : []);
    const loose = new Set((lay.loose ?? []).map((l) => `l:${l.key}`));
    setSels((s) => {
      const keep = (k: Key) => (k.startsWith('s:') ? ids.has(k.slice(2)) : k.startsWith('l:') ? loose.has(k) : true);
      const n = stepId === undefined ? new Set([...s].filter((k) => !k.startsWith('s:') && keep(k))) : s.has(stepKey(stepId)) ? new Set([...s].filter(keep)) : new Set([stepKey(stepId)]);
      return n.size === s.size && [...n].every((k) => s.has(k)) ? s : n;
    });
  }, [stepId, prev?.workflow, lay.loose]);
  const [name, setName] = useState('');
  const [naming, setNaming] = useState(false);   // the New playbook row is an input while a name is typed
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [tpl, setTpl] = useState(BLANK);
  useEffect(() => {
    if (!naming) return;
    setTpl(BLANK);
    get<{ templates: TemplateInfo[] }>('/api/templates').then((r) => setTemplates(r.templates), () => undefined);
  }, [naming]);
  const [probOpen, setProbOpen] = useState(false);   // the problems list hangs under the toolbar (always in Code)
  const [msg, setMsg] = useState('');
  const menu = useRowMenu();
  const ta =useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const dirty = file !== null && text !== saved;
  const disk = useRef(''); // the file's text as this editor last read or wrote it; a ref, because a save can run from an older render (saveAfter)
  const moved = useRef(false); // a save was refused because the file changed: its row opens it again
  // a step that no longer exists cannot stay the primary (deleted with its parent, or removed in Code)
  useEffect(() => {
    if (stepId && prev?.workflow && prev.for === text && !flatSteps(prev.workflow.steps).some((s) => s.id === stepId)) setStepId(undefined);
  }, [prev]);
  // `restore` is read at mount only; later changes to it are our own reports coming back.
  const first = useRef(restore);
  const wantStep = useRef<string | undefined>(undefined);
  // Hold back onState until the restore finished, so a half-restored view never overwrites the stored state.
  const [restored, setRestored] = useState(!restore?.workflow);
  // The stored per-workflow view. A ref, so two writes in one tick (a camera and a layout) never overwrite each other.
  const canvas = useRef(restore?.canvas);
  const hist = useRef(emptyHistory()); // lives here, so it is gone after a reload and after the Chat tab unmounts this
  const setView = (path: string, patch: Partial<CanvasView>) => {
    canvas.current = { ...canvas.current, [path]: { ...canvas.current?.[path], ...patch } };
    onState({ canvas: canvas.current });
  };

  const refresh = () => get<{ workflows: Listed[] }>(`/api/workflows?cwd=${encodeURIComponent(sess.cwd)}`).then((r) => { setList(r.workflows); return r.workflows; }).catch((e) => { setMsg(e.message); return undefined; });
  useEffect(() => {
    void refresh().then(async (l) => {
      const want = first.current;
      if (!want?.workflow) return;
      if (!l) return setRestored(true);
      const path = restoreFile(want.workflow, l);
      if (path && await open(path, true)) {
        wantStep.current = want.stepId;
        if (want.stepId === undefined) setRestored(true);
      } else {
        onState({ workflow: undefined, stepId: undefined });
        setRestored(true);
      }
    });
  }, [sess.id]);
  useEffect(() => {
    if (restored && file !== null) onState({ workflow: file, stepId });
  }, [file, stepId, restored]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty]);
  // The layout is written only while the buffer is clean: a discarded buffer must not leave layout changes behind.
  useEffect(() => {
    if (restored && file !== null && !dirty) setView(file, { script: undefined, free: undefined, loose: undefined, ...lay });
  }, [lay, dirty]);

  // Right-click, Shift+F10 or the menu key on a playbook row. Delete removes the file for good; an editor open on it goes back to the list.
  const listItems = (w: Listed): MenuItem[] => [
    { label: 'Open', go: () => pick(w.path) },
    ...(sess.status === 'idle' ? [{ label: 'Run', go: () => { post(`${base}/run`, { path: w.path }).then(() => onChat()).catch((e: Error) => setMsg(e.message)); } }] : []),
    ...(w.skill ? [] : ['-' as const, {
      label: 'Delete…', danger: true,
      confirm: {
        words: `Delete the playbook "${w.name}"? Its file ${w.path.split(/[\\/]/).pop()} is removed from the folder. This cannot be undone.`, yes: 'Delete',
        go: () => {
          deletePlaybook(sess.id, w.path).then(() => {
            if (w.path === file) { setFile(null); setText(''); setSaved(''); setPrev(null); setStepId(undefined); onState({ workflow: undefined, stepId: undefined }); }
            return refresh();
          }).catch((e: Error) => setMsg(e.message));
        },
      },
    }]),
  ];
  const leave = () => !dirty || window.confirm('Discard unsaved changes?');
  const open = async (path: string, force = false) => {
    if (!force && !leave()) return;
    try {
      const r = await get<{ path: string; text: string }>(`${base}/workflow?path=${encodeURIComponent(path)}`);
      const t = r.text.replace(/\r\n/g, '\n');
      const { cam: _cam, ...stored } = canvas.current?.[r.path] ?? {};
      disk.current = t; moved.current = false;
      setFile(r.path); setText(t); setSaved(t); setStepId(undefined); setMsg(''); setPrev(null); got.current = undefined; setLay(stored); hist.current = emptyHistory();
      return true;
    } catch (e) {
      setMsg((e as Error).message);
      return false;
    }
  };
  const pick = (path: string) => { if (path !== file || moved.current) void open(path); };

  useEffect(() => {
    if (file === null) return;
    let stale = false;
    // an edit's own reply was this text's preview already; asking again would only re-sync every draft field under the user's typing
    if (skipPreview(got.current, file, text, stepId, prev?.for)) return;
    const t = setTimeout(() => {
      post<Preview>(`${base}/preview`, { text, path: file, ...(stepId ? { stepId } : {}) }).then((p) => {
        if (stale) return;
        setPrev({ ...p, for: text });
        if (wantStep.current !== undefined) {
          const keep = restoreStep(wantStep.current, p.steps);
          wantStep.current = undefined;
          setStepId((cur) => cur ?? keep);
          setRestored(true);
        }
      }).catch((e: Error) => {
        if (!stale && waiting.current.length) { saveAfter.current = false; setMsg(`Your last change is not in the playbook yet: ${e.message}`); }
        if (!stale && wantStep.current !== undefined) { wantStep.current = undefined; setRestored(true); }
      });
    }, 300);
    return () => { stale = true; clearTimeout(t); };
  }, [text, file, stepId]);

  const fileRef = useRef(file);
  const textRef = useRef(text);
  const layRef = useRef(lay);
  fileRef.current = file;
  textRef.current = text;
  layRef.current = lay;
  const busy = useRef(false);
  const got = useRef<Got>(undefined); // what the last edit reply already previewed
  const saveAfter = useRef(false); // Ctrl+S while a draft was committing: save the text that edit produces
  const confirmed = useRef(new Set<string>());
  // What was typed into a field while another change was still on its way: sent when that one has landed, never dropped. Canvas gestures are not kept: they were made on the older picture.
  const waiting = useRef<{ file: string; fn: (w: Workflow) => Workflow; o: EditOpts }[]>([]);
  const [landed, setLanded] = useState(0);
  // Canvas edits go model -> server print -> this same buffer. One at a time; a reply for another file or text is dropped.
  // `o.lay` changes the layout in the same undo step; `o.then` hears whether the reply landed.
  const edit = (fn: (w: Workflow) => Workflow, o?: EditOpts) => {
    const sent = (() => {
      if (file === null || !prev?.workflow) return false;
      if (busy.current || prev.for !== text) {
        if (o?.typed) { waiting.current.push({ file, fn, o }); return true; }
        setMsg(WAIT);
        return false;
      }
      const stop = o?.structural ? blocked(prev.diagnostics) : undefined; // a file that already has an error takes no structural edit
      if (stop) { setMsg(stop); return false; }
      if (prev.reformats && !confirmed.current.has(file)) {
        if (!window.confirm('Editing in Visual or with the Budget form reformats this playbook file. Comments, unknown lines, frontmatter comments and unknown keys, and custom order are not kept. Continue?')) return false;
        confirmed.current.add(file);
      }
      const next = fn(prev.workflow);
      if (next === prev.workflow) return false; // a no-op edit sends nothing
      if (o?.lay && tooBig(o.lay(lay))) { setMsg(FULL); return false; }
      busy.current = true;
      if (o?.structural) setMsg('');
      const at ={ file, text, lay, prev };
      post<Preview>(`${base}/preview`, { path: file, workflow: next, ...(stepId ? { stepId } : {}) })
        .then((r) => {
          if (fileRef.current !== at.file || textRef.current !== at.text || r.text === undefined) { saveAfter.current = false; return o?.then?.(false); }
          if (o?.structural) { // only a new error refuses; a new warning applies and its words go in the note
            const bad = newErrors(at.prev.diagnostics, r.diagnostics);
            if (bad.length) { saveAfter.current = false; setMsg(`Not applied: ${bad[0]}`); return o.then?.(false); }
          }
          const laid = o?.lay ? o.lay(layRef.current) : layRef.current;
          const after = r.workflow ? pruneLayout(laid, r.workflow) : laid; // the place of a step that is no longer free goes
          hist.current = push(hist.current, { before: { text: at.text, lay: at.lay, prev: at.prev }, after: { text: r.text, lay: after, prev: { ...r, for: r.text } } });
          got.current = { file: at.file, text: r.text, step: stepId };
          setText(r.text);
          setPrev({ ...r, for: r.text });
          setLay(after);
          if (o?.structural) { const warned = newWarnings(at.prev.diagnostics, r.diagnostics); if (warned.length) setMsg((m) => [m, ...warned].filter(Boolean).join(' ')); }
          o?.then?.(true);
          if (saveAfter.current && !waiting.current.length) { saveAfter.current = false; void save(r.text); }
        })
        .catch((e) => { saveAfter.current = false; setMsg((e as Error).message); o?.then?.(false); })
        .finally(() => { busy.current = false; setLanded((n) => n + 1); });
      return true;
    })();
    if (!sent) o?.then?.(false);
    return sent;
  };
  useEffect(() => {
    if (!waiting.current.length || busy.current || prev?.for !== text) return;
    while (waiting.current.length && !busy.current) {
      const e = waiting.current.shift()!;
      if (e.file === file) edit(e.fn, e.o);
    }
    // the last one changed nothing, so no reply will do the save that waits
    if (saveAfter.current && !busy.current) { saveAfter.current = false; void save(); }
  }, [prev, text, landed]);
  // The editor state may not cross the server's cap; a layout that shrinks is always allowed.
  const tooBig = (next: Layout) => file !== null && stateBytes({ ...canvas.current, [file]: { ...canvas.current?.[file], ...next } }) > STATE_MAX && stateBytes(next) > stateBytes(lay);
  // A layout-only change: refused while an edit is in flight, nothing to do when it changes nothing.
  const setLayout = (fn: (l: Layout) => Layout) => {
    const next = fn(lay);
    if (busy.current) { setMsg(WAIT); return false; }
    if (JSON.stringify(next) === JSON.stringify(lay)) return false;
    if (tooBig(next)) { setMsg(FULL); return false; }
    hist.current = push(hist.current, { before: { text, lay, prev }, after: { text, lay: next, prev } });
    setLay(next);
    return true;
  };
  // Undo and redo restore the buffer and the layout from the snapshot; the server is not asked.
  const step = (go: typeof undo) => {
    if (file === null) return false;
    if (busy.current) { setMsg(WAIT); return false; }
    const r = go(hist.current, text);
    if (r === 'stale') { hist.current = emptyHistory(); setMsg('Undo history was cleared because the text was edited in Code.'); }
    else if (r) { hist.current = r.h; setText(r.to.text); setLay(r.to.lay); if (r.to.prev) setPrev(r.to.prev as Preview); return true; }
    return false;
  };
  // ponytail: a step is added as a sibling after the selection; into a container only by dragging
  const add = (kind: StepKind) => { if (prev?.workflow && edit((w) => addStep(w, kind, stepId))) setStepId(newId(prev.workflow, kind)); };
  useEffect(() => { stepHook.add = add; return () => { delete stepHook.add; }; });   // Ctrl+K offers the steps while this is mounted
  // keys are 's:<id>' (in the file) and 'l:<key>' (parked); both go in one undo step
  const del = (keys: Key[], then?: (applied: boolean) => void) => {
    const ids = stepIds(keys), parked = keys.filter((k) => k.startsWith('l:')).map((k) => k.slice(2));
    if (!ids.length) { then?.(setLayout((l) => removeLoose(l, parked))); return; }
    // a Check that holds steps is unwrapped (its steps stay); what stays and what links went is said in the note, a refusal in the same place
    let said = '', refused = false;
    const sent = edit((w) => {
      const r = deleteKeeping(w, ids);
      if ('refused' in r) { said = r.refused; refused = true; return w; }
      said = r.note;
      return r.w;
    }, { lay: (l) => removeLoose(l, parked), structural: true, then: (ok) => {
      then?.(ok);
      if (ok && said) setMsg((m) => [m, said].filter(Boolean).join(' '));
      else if (refused) setMsg(said);
    } });
    if (sent && stepId !== undefined && ids.includes(stepId)) setStepId(undefined);
  };
  useEffect(() => {
    if (sels.size > 1) setMsg((m) => (m === '' || /blocks selected\.$/.test(m) ? `${sels.size} blocks selected.` : m));
    else setMsg((m) => (/blocks selected\.$/.test(m) ? '' : m));
  }, [sels]);

  // One save after the other: a second one sent before the first is answered would name the older text as the one on disk.
  const saving = useRef(Promise.resolve());
  const save = (t = text) => {
    const opened = disk.current;
    return (saving.current = saving.current.then(() => saveNow(t, opened)));
  };
  const saveNow = async (t: string, opened: string) => {
    if (file === null) return;
    try {
      const ok = await saveOver((was) => put(`${base}/workflow`, { path: file, text: t, ...(was !== undefined ? { was } : {}) }), fileRef.current === file ? disk.current : opened,
        () => window.confirm('This playbook changed on disk since you opened it. Write your version over it?'));
      if (!ok) {
        moved.current = true;
        return setMsg('Not saved: the file changed on disk since you opened it. Click it in the list to open that version.');
      }
      if (fileRef.current === file) { disk.current = t; moved.current = false; setSaved(t); }
      setMsg(run.live && run.workflow === prev?.name
        ? 'Saved. The run that is going keeps the version it started with; this change applies to the next run.' : 'Saved.');
      void refresh();
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  // Blurring the focused field commits its draft through edit(); the save then waits for that edit's text.
  const saveWithDraft = () => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) a.blur();
    if (busy.current || waiting.current.length) saveAfter.current = true;
    else void save();
  };
  const create = async () => {
    if (!NAME.test(name)) return setMsg('Use lowercase letters, digits and dashes, starting with a letter or digit.');
    const rel = `.reins/workflows/${name}.reins.md`;
    try {
      if (!leave()) return;
      const made = await get<{ text: string }>(templateUrl(tpl, name));
      await put(`${base}/workflow`, { path: rel, text: made.text, create: true });
      setName('');
      setNaming(false);
      await refresh();
      await open(rel, true);
    } catch (e) {
      setMsg(e instanceof ApiError && e.status === 409 ? 'A playbook with that name already exists.' : (e as Error).message);
    }
  };

  const marks = useMemo(() => {
    const m = new Map<number, 'error' | 'warning'>();
    for (const d of prev?.diagnostics ?? []) if (m.get(d.pos.line) !== 'error') m.set(d.pos.line, d.severity);
    return m;
  }, [prev]);
  const lines = useMemo(() => highlight(text), [text]);
  // ponytail: marks hide when the file's (id, kind) list differs from the run's (default ids are positional); a run logged before that list existed keeps the clean-buffer rule.
  const same = run.stepsAtStart !== undefined && !!prev?.workflow && sameSteps(flatSteps(prev.workflow.steps).map((s) => ({ id: s.id, kind: s.kind })), run.stepsAtStart);
  const match = run.stepsAtStart ? same : !dirty;
  const ours = prev?.name !== undefined && prev.name === run.workflow;
  const gone = run.runId !== undefined && run.runId === dismissed && PHASE[run.phase].ended; // a resumed run (same id) is not ended, so it comes back
  const showStatus = ours && match && !gone;
  // the toolbar's words: a start in flight or refused, or how the run of this file ended (a run that is going is the run line's)
  const words = ours || !prev?.workflow ? endedLine(run, starting, dismissed) : starting;
  // Follow: the canvas keeps the running block in view until the user moves the camera (onUserCam), or presses Follow again. 
  const userCam = useRef<() => void>(undefined);
  userCam.current = () => { if (following && showStatus && run.live) setFollowing(false); };   // the Follow button shows it
  const onUserCam = useCallback(() => userCam.current?.(), []);
  const went = useMemo(() => (showStatus ? run.went : undefined), [run.runId, run.went.length, showStatus]);
  const endedPhase = run.phase in ENDED ? run.phase as keyof typeof ENDED : undefined;
  const ended = showStatus && run.endedAt && endedPhase ? { id: run.endedAt, phase: endedPhase } : undefined;
  const now = showStatus && run.live ? [...run.current].reverse().find((id) => prev?.steps.some((s) => s.id === id)) : undefined;
  // The knot's "Blocks ↗" from Chat: consumed once, and only when the preview of the open buffer is here (it starts empty and arrives after a delay).
  // ponytail: for a step of a workflow that is not open, or of an earlier run, it only says so; it never opens the file.
  const consumed = useRef<number | undefined>(undefined);
  const [go, setGo] = useState<{ id: string; n: number }>();
  useEffect(() => {
    if (!reveal || reveal.n === consumed.current) return;
    if (file === null ? !restored : prev?.for !== text) return;
    consumed.current = reveal.n;
    onRevealed();
    const has = !!prev?.workflow && flatSteps(prev.workflow.steps).some((s) => s.id === reveal.id);
    if (reveal.runId !== run.runId) setMsg(EARLIER);
    else if (ours && !showStatus) setMsg('The file changed since this run started.');
    else if (!ours || !has) setMsg(`\`${reveal.id}\` is a step of \`${run.workflow}\`, which is not open. Open it from the list.`);
    else { setStepId(reveal.id); setGo({ id: reveal.id, n: reveal.n }); }
  }, [reveal?.n, file, prev, text, restored]);
  const ran = (id: string) => showStatus && firstRowOf(run, sess.rows, id) !== undefined; // the file must be the one this run shows

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); }
    else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end');
      setText(el.value);
    }
  };
  const mirror = () => {
    if (!ta.current) return;
    for (const el of [pre.current, gutter.current]) if (el) { el.scrollTop = ta.current.scrollTop; el.scrollLeft = ta.current.scrollLeft; }
  };
  const jump = (line: number) => {
    const el = ta.current;
    if (!el) return;
    el.focus();
    const o = lineOffset(text, line);
    el.setSelectionRange(o, o);
  };
  const pendingLine = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (view !== 'text' || pendingLine.current === undefined) return;
    jump(pendingLine.current);
    pendingLine.current = undefined;
  }, [view]);
  const visual = view !== 'text';
  const sel = stepId && prev?.workflow ? flatSteps(prev.workflow.steps).find((s) => s.id === stepId) : undefined;

  const fileName = file === null ? '' : file.split(/[\\/]/).at(-1);
  // clean: a short word in the toolbar; with problems: the list hangs under the toolbar (css)
  const diagnostics = (
    <ul className="diags" aria-label="Diagnostics" hidden={view !== 'text' && !probOpen}>
      {(prev?.diagnostics ?? []).map((d, i) => (
        <li key={i}><button className={d.severity === 'error' ? 'bad' : 'warn'} onClick={() => jump(d.pos.line)}>line {d.pos.line}: {d.message}</button></li>
      ))}
      {prev && prev.diagnostics.length === 0 && <li className="ok">No problems.</li>}
    </ul>
  );
  const states = useMemo(() => (showStatus && prev?.workflow ? lineStates(flatSteps(prev.workflow.steps), run.steps) : new Map<number, string>()), [showStatus, prev?.workflow, run.steps]);
  const onTitle = (e: SyntheticEvent) => e.target instanceof Element && e.target.closest('.cv-start') !== null;
  const pickTitle = () => { setSels(new Set()); setStepId(undefined); setTitleSel(true); };

  const problemCount = file !== null ? prev?.diagnostics.length ?? 0 : 0;
  // the list of playbooks: in the sidebar's Playbooks, or on the page itself when that is not open
  const wfs = (
    <div className="wflist">
      {menu.node}
      <SuggestedPlaybooks cwd={sess.cwd} tick={tick} onOpen={setDraftId} />
      {naming ? (
        <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <input aria-label="Playbook name" placeholder="name" autoFocus value={name} onChange={(e) => setName(e.target.value)}
            onBlur={(e) => { if (!name && !(e.relatedTarget instanceof HTMLButtonElement)) setNaming(false); }} onKeyDown={(e) => { if (e.key === 'Escape') { setName(''); setNaming(false); } }} />
          {templates.length > 1 && (
            <Dropdown label="Template" value={tpl} onChange={setTpl}
              options={templateChoices(templates).map((c) => ({ value: c.id, label: c.label, disabled: c.disabled }))} />
          )}
        </form>
      ) : <button className="item" onClick={() => setNaming(true)}><Icon name="plus" />New playbook</button>}
      {scopeGroups(list).map((g) => (
        <section key={g.title} className="group">
          <header>{g.title}</header>
          <ul>
            {g.items.map((w) => (
              <li key={w.path} onContextMenu={(e) => menu.open(e, listItems(w))}>
                <button className="item" aria-current={w.path === file ? 'true' : undefined} onClick={() => pick(w.path)}>
                  <WorkflowName w={w} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {list.length === 0 && <p className="hint">No playbooks yet.</p>}
    </div>
  );
  return (
    <div className="texttab">
      {problems && problemCount > 0 && createPortal(
        <button className={`it ${prev!.diagnostics.some((d) => d.severity === 'error') ? 'bad' : 'warn'}`} aria-expanded={probOpen} title="Show the problems of this playbook" onClick={() => setProbOpen((o) => !o)}>
          {problemCount} problem{problemCount === 1 ? '' : 's'}
        </button>, problems)}
      {slot && createPortal(wfs, slot)}
      <section className="editor">
        {draftId !== undefined && (
          <div role="dialog" aria-label="Suggested playbook" className="draft-over">
            <DraftPlaybook key={draftId} cwd={sess.cwd} id={draftId} onLeave={() => setDraftId(undefined)}
              onChanged={() => { setTick((n) => n + 1); void refresh(); }} onOpenPlaybook={(p) => { setDraftId(undefined); void open(p); }} />
          </div>
        )}
        <div className="ebar">
          <div className="seg" role="tablist" aria-label="Playbook view">
            <button role="tab" aria-selected={view === 'blocks'} onClick={() => onView('blocks')}>Visual</button>
            <button role="tab" aria-selected={view === 'text'} onClick={() => onView('text')}>{CODE_TAB}</button>
          </div>
          {file !== null && <><b className="sx-wfname" title={fileName}>{fileName}</b>{dirty && <span className="dirty" title="Unsaved changes" role="img" aria-label="unsaved changes"> ●</span>}</>}
          <span className="grow" />
          {words && <span className="sx-ended-words" role={run.live || run.open.length > 0 ? undefined : 'status'} title={words}>{words}</span>}
          {ours && !match && !gone && run.stepsAtStart && <span className="t2" role="note">The file changed since this run started; marks are hidden.</span>}
          {words && <>
            {PHASE[run.phase].resumable && sess.status === 'idle' && run.runId && !starting && <button onClick={() => act.resume(run.runId!)}>Resume</button>}
            <button onClick={() => { onDismiss(run.runId); }}>Dismiss</button>
          </>}
          {file !== null && (
            <>
              {diagnostics}
              <ShareButton name={shareName(file)} text={text} disabled={dirty} />
              <button onClick={saveWithDraft} disabled={!dirty}>Save</button>
            </>
          )}
        </div>
        {file === null ? <div className="wfpick"><p className="hint">Pick a playbook, or make a new one.</p>{!slot && wfs}</div> : (
          <>
            {visual && prev && !prev.workflow && <p className="hint">This file does not parse. Fix it in Code.</p>}
            {visual && prev?.workflow && (
              <div className="canvaswrap" tabIndex={-1}
                onClick={(e) => { if (onTitle(e)) pickTitle(); }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveWithDraft(); }
                  else if (e.key === 'Enter' && onTitle(e)) pickTitle();
                }}>
                <StatusCtx.Provider value={{ status: run.steps, show: showStatus, ended, ...(run.thinking !== undefined ? { thinking: run.thinking } : {}),
                  ...(showStatus && run.live ? { live: { stepOf: run.stepOf, open: run.open, current: run.current, asking: asked(run.open, run.current), sess, answer: act.answer, onChat } } : {}) }}>
                  <DiscCtx.Provider value={sessionModel?.label.replace(/ \(this chat\)$/, '')}>
                  <RoleModelCtx.Provider value={roleModel}>
                  <TimingCtx.Provider value={{ rows: sess.rows, live: run.live }}>
                  <Canvas key={file} w={prev.workflow} sel={sels} primary={stepId} cam={canvas.current?.[file]?.cam} lay={lay}
                    onEdit={edit} onSel={(keys, primary) => { setSels(keys); setStepId(primary); setTitleSel(false); }} onNote={setMsg} onEditInText={(line) => { pendingLine.current = line; onView('text'); }} onDelete={del} onUndo={() => step(undo)} onRedo={() => step(redo)} reveal={go} ran={ran} onShowInChat={onChat} follow={following ? now : undefined} followTick={run.thinking} went={went} following={following}
                    onFollow={showStatus && run.live ? setFollowing : undefined} onUserCam={onUserCam} onCam={(cam) => { if (restored) setView(file, { cam }); }} />
                  </TimingCtx.Provider>
                  </RoleModelCtx.Provider>
                  </DiscCtx.Provider>
                </StatusCtx.Provider>
                {sels.size > 1 ? (
                  <aside className="bpanel" aria-label="Selection panel">
                    <h3>{sels.size} blocks selected</h3>
                    <button className="danger" onClick={() => del([...withoutNested(prev.workflow!, sels)], toWorkspace)}>Delete</button>
                  </aside>
                ) : sel ? <Inspector key={sel.id} w={prev.workflow} onNote={setMsg} step={sel} all={flatSteps(prev.workflow.steps)} cond={prev.steps.find((s) => s.id === sel.id)?.cond}
                  turn={prev.turn} rev={prev} models={models} efforts={efforts} sessionModel={sessionModel} sessionEffort={sessionEffort} sess={sess} onStop={() => { stopSession(sess, setMsg); }} onEdit={edit} onShowInChat={ran(sel.id) ? () => onChat(sel.id) : undefined} onDelete={() => del([stepKey(sel.id)], toWorkspace)} onEditInText={() => { pendingLine.current = sel.pos?.line ?? 1; onView('text'); }} />
                  : [...sels].some((k) => k.startsWith('l:')) ? <aside className="bpanel" aria-label="Loose block"><p className="hint">Not connected: this block is not part of the playbook and never runs. Ctrl+Z puts it back; Delete removes it.</p></aside>
                  : titleSel ? <Inspector w={prev.workflow} rev={prev} models={models} efforts={efforts} sessionModel={sessionModel} sessionEffort={sessionEffort} onEdit={edit} onNote={setMsg} modelPicker={modelPicker} onEditInText={() => { pendingLine.current = 1; onView('text'); }} /> : null}
                <InspectorGrip />
                <InspectorToggle />
              </div>
            )}
            {view === 'text' && <div className="ed">
              <div className="gutter" ref={gutter} aria-hidden>
                {lines.map((l) => <div key={l.line} className={`ln ${marks.get(l.line) ?? ''}`} data-state={states.get(l.line)}>{marks.has(l.line) ? '●' : l.line}</div>)}
              </div>
              <div className="edbody">
                <pre ref={pre} aria-hidden>
                  {lines.map((l) => (
                    <div key={l.line} className={`ln ${marks.get(l.line) ? `wavy ${marks.get(l.line)}` : ''}`} data-state={states.get(l.line)}>
                      {l.spans.length === 0 ? ' ' : l.spans.map((s, i) => <span key={i} className={`hl-${s.cls}`} data-colour={s.cls === 'heading' ? headingColour(s.text) : undefined}>{s.text}</span>)}
                    </div>
                  ))}
                </pre>
                <textarea ref={ta} aria-label="Playbook text" spellCheck={false} wrap="off" value={text}
                  onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onScroll={mirror} />
              </div>
            </div>}
          </>
        )}
        {msg && <div className="note" role="status">{msg}</div>}
      </section>
    </div>
  );
}
