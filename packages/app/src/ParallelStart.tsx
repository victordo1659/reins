import { Fragment, useEffect, useRef, useState } from 'react';
import { showText } from '../../core/src/display.js';
import { get, previewRun, saveWork, startRun } from './api.js';
import type { RunSpec } from './parallel.js';
import { PLAIN_CAP_USD, specFromLines } from './parallelPlain.js';
import type { CheckInfo } from './StartPanel.js';
import './parallel-plain.css';

const usd = (n: number) => `$${n}`;

export function PreviewLines({ repo, spec }: { repo: string; spec: RunSpec }) {
  const row = (label: string, value: string | undefined, cmd = false, key = label) => value === undefined ? null : (
    <Fragment key={key}><dt>{label}</dt><dd className={cmd ? 'cmd' : undefined}>{cmd ? <code>{showText(value)}</code> : showText(value)}</dd></Fragment>
  );
  return (
    <div className="preview">
      <p>{showText(spec.title)}</p>
      <dl>
        {row('Repo', repo)}
        {spec.tasks.map((k) => [
          row('Task', [k.name, k.model, k.effort].filter(Boolean).join('  '), false, k.slug),
          row('Needs', k.needs?.join(', '), false, `needs ${k.slug}`),
          row('Files', k.files?.join(', '), false, `files ${k.slug}`),
        ])}
        {row('Install', spec.install, true)}
        {row('Gate', spec.gate, true)}
        {row('Retry', spec.gateRetry, true)}
        {row('Check weight', spec.gateWeight?.toString())}
        {row('Runner', spec.runner)}
        {row('Planner', spec.plannerModel)}
        {row('Accepted failures', spec.expectFail?.map((e) => `${e.file ?? e.test}: ${e.reason}`).join('; '))}
        {row('Reports', spec.reports)}
        {row('Copy', spec.copy.length ? spec.copy.join(', ') : undefined)}
        {row('Cap', spec.capUsd !== undefined ? usd(spec.capUsd) : undefined)}
        {row('Approve', spec.approve)}
      </dl>
      {(spec.install !== undefined || spec.gate !== undefined) && <p>Start runs these commands in a shell.</p>}
    </div>
  );
}

const NOT_REPO = 'Running tasks at once needs this folder to be a git project. Reins can\'t do that yet; ask the AI in a chat to "set up git and save everything".';
const DIRTY = 'This project has changes that are not saved in git yet. Each task starts from the last save, so these would be left out.';
const COPY = 'Each task gets its own copy of the project.';
const SHOWN = 20;

/** The check for a folder: the saved one, else the one found. A saved "no check" (no command) is no check; a 400 (no open chat there) is no check. */
const checkOf = (c: CheckInfo): string | undefined => (c.saved ? c.saved.command : c.found?.command);

/** The words that say what a run will do. Each line is true in the code that runs (spec item 2, step 3). */
const wordsFor = (check: string | undefined, fence: boolean, install: string): string[] => [
  check === undefined
    ? `${COPY} No check was found, so when the tasks are done, press Merge to bring their changes back.`
    : `${COPY} When a task finishes and your check (${showText(check)}) passes, its changes are kept. When all are done, ${fence ? 'Reins puts them back into your project, or asks you to press Merge.' : 'press Merge to bring them back.'}`,
  ...(install ? [`Each copy first runs ${showText(install)} to get what your check needs.`] : []),
  fence
    ? 'Tasks may read and edit files in their own copy and run tests, lint and type checks. Anything else is refused, and the task carries on without it.'
    : 'Each tool request asks you in the task\'s chat.',
];

function PlainForm({ cwd, onStarted, onError, close, other }: { cwd?: string; onStarted: () => void; onError: (m: string) => void; close: () => void; other: (folder: string) => void }) {
  const [folder, setFolder] = useState(cwd ?? '');
  const [text, setText] = useState('');
  const [install, setInstall] = useState('');
  const [cap, setCap] = useState(String(PLAIN_CAP_USD));
  const [fence, setFence] = useState(true);
  const [check, setCheck] = useState<string>();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewRun>>>();
  const [problem, setProblem] = useState<string>();
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);   // the install box is the user's once they touch it, even when they empty it
  const filledFor = useRef<string | undefined>(undefined);
  const dir = folder.trim();
  const capUsd = Number(cap);
  const body = specFromLines(text, { ...(check !== undefined ? { check } : {}), ...(install.trim() ? { install: install.trim() } : {}), capUsd: Number.isFinite(capUsd) && capUsd > 0 ? capUsd : PLAIN_CAP_USD, fence });
  const n = body.tasks.length;
  const key = JSON.stringify(body);

  useEffect(() => {
    let live = true;
    setCheck(undefined);
    if (dir) get<CheckInfo>(`/api/check?cwd=${encodeURIComponent(dir)}`).then((c) => { if (live) setCheck(checkOf(c)); }, () => undefined);
    return () => { live = false; };
  }, [dir]);

  useEffect(() => {
    edited.current = false;
    filledFor.current = undefined;
    setInstall('');
  }, [dir]);

  useEffect(() => {
    setPreview(undefined);
    if (!dir || n === 0) { setProblem(undefined); return; }
    let live = true;
    const t = setTimeout(() => {
      previewRun(dir, { spec: body }).then((r) => {
        if (!live) return;
        setProblem(undefined);
        setPreview(r);
        if (filledFor.current !== dir) {
          filledFor.current = dir;
          if ('spec' in r && r.install && !edited.current) setInstall(r.install);
        }
      }).catch((e) => { if (live) setProblem((e as Error).message); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [dir, key, tick]);

  const dirty = preview && 'dirty' in preview ? preview.dirty ?? [] : [];
  const notRepo = !!preview && 'notRepo' in preview;
  const ready = !!preview && !notRepo && dirty.length === 0 && !problem && Number.isFinite(capUsd) && capUsd > 0 && !busy;
  const save = () => {
    setBusy(true);
    saveWork(dir, dirty).then(() => { setProblem(undefined); setTick((t) => t + 1); }).catch((e) => setProblem((e as Error).message)).finally(() => setBusy(false));
  };
  const start = () => {
    setBusy(true);
    startRun(dir, body).then(() => { onStarted(); close(); }).catch((e) => onError((e as Error).message)).finally(() => setBusy(false));
  };
  return (
    <div className="parallelstart plainrun">
      <h3>Run several tasks at once</h3>
      <label>Project folder
        <input value={folder} onChange={(e) => setFolder(e.target.value)} />
      </label>
      <label>One task per line
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <label>Install command
        <input value={install} onChange={(e) => { edited.current = true; setInstall(e.target.value); }} />
      </label>
      <label className="pr-cap">Stop spending at $
        <input type="number" min="0" step="any" aria-label="Spend limit in USD" value={cap} onChange={(e) => setCap(e.target.value)} />
        for all tasks
      </label>
      <label className="pr-fence">
        <input type="checkbox" checked={fence} onChange={(e) => setFence(e.target.checked)} />
        Let tasks work without asking (only file edits in their copy and tests)
      </label>
      <div className="pr-words">{wordsFor(check, fence, install.trim()).map((w) => <p key={w}>{w}</p>)}</div>
      {notRepo && <p className="pr-warn">{NOT_REPO}</p>}
      {dirty.length > 0 && (
        <div className="pr-warn">
          <p>{DIRTY}</p>
          <ul>{dirty.slice(0, SHOWN).map((f) => <li key={f}>{showText(f)}</li>)}</ul>
          {dirty.length > SHOWN && <p>and {dirty.length - SHOWN} more</p>}
          <button onClick={save} disabled={busy}>Save them in git now</button>
        </div>
      )}
      {problem && <p className="pr-warn" role="alert">{showText(problem)}</p>}
      <div className="actions">
        <button className="primary" onClick={start} disabled={!ready}>Start</button>
        <button onClick={close}>Cancel</button>
      </div>
      <button className="pr-link" onClick={() => other(dir)}>Use a tasks file instead</button>
    </div>
  );
}

function FileForm({ cwd, onStarted, onError, close, other }: { cwd?: string; onStarted: () => void; onError: (m: string) => void; close: () => void; other: (folder: string) => void }) {
  const [file, setFile] = useState('');
  const [preview, setPreview] = useState<{ repo: string; spec: RunSpec } | undefined>();
  const [busy, setBusy] = useState(false);
  const read = () => {
    if (!cwd) return;
    setBusy(true);
    previewRun(cwd, { file: file.trim() }).then((r) => { if ('spec' in r) setPreview(r); }).catch((e) => onError((e as Error).message)).finally(() => setBusy(false));
  };
  const start = () => {
    if (!cwd || !preview) return;
    setBusy(true);
    startRun(cwd, preview.spec).then(() => { onStarted(); close(); }).catch((e) => onError((e as Error).message)).finally(() => setBusy(false));
  };
  return (
    <div className="parallelstart">
      <label>Tasks file
        <input value={file} disabled={!cwd} onChange={(e) => { setFile(e.target.value); setPreview(undefined); }} placeholder="tasks.json" />
      </label>
      {!cwd && <p className="hint">Open a session in the repo first.</p>}
      <div className="actions">
        {!preview && <button onClick={read} disabled={!cwd || !file.trim() || busy}>Read</button>}
        <button onClick={close}>Cancel</button>
      </div>
      {preview && (
        <>
          <PreviewLines repo={preview.repo} spec={preview.spec} />
          <button className="primary" onClick={start} disabled={busy}>Start</button>
        </>
      )}
      <button className="pr-link" onClick={() => other(cwd ?? '')}>Use the plain form instead</button>
    </div>
  );
}

/** `inPop`: drawn inside a popover that is already open; leaving calls it, and there is no opener button. */
export function ParallelStart({ cwd, onStarted, onError, inPop }: { cwd?: string; onStarted: () => void; onError: (m: string) => void; inPop?: () => void }) {
  const [open, setOpen] = useState(!!inPop);
  const [byFile, setByFile] = useState(false);
  const [typed, setTyped] = useState<string>();   // the folder the plain form had, so the tasks-file form reads the same one
  const close = () => { if (inPop) return inPop(); setOpen(false); setByFile(false); setTyped(undefined); };
  if (!open) return <button className="parallelopen" onClick={() => setOpen(true)}>Parallel run</button>;
  const Form = byFile ? FileForm : PlainForm;
  return <Form cwd={typed || cwd} onStarted={onStarted} onError={onError} close={close} other={(f) => { setTyped(f); setByFile(!byFile); }} />;
}
