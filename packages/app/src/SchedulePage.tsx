import { useEffect, useState, type MouseEvent } from 'react';
import type { Job, Run } from '@reins/server/mods/scheduler/jobs.js';
import { ApiError, del, get, post, put } from './api.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { isDesktop } from './notify.js';
import { Dropdown } from './Dropdown.js';
import { OptionPicker } from './OptionPicker.js';
import type { Provider } from './Chat.js';
import { modelGroups } from './usage.js';
import './schedule-page.css';

/** `gone`: the server says the run's chat was deleted. */
export type CronRun = Run & { gone?: boolean };
export type CronJob = Job & { runs: CronRun[]; last?: CronRun };
export type CronList = { jobs: CronJob[]; tray: boolean; autoApprove: boolean };
type Delivery = { id: string; label: string };

const pad = (n: number) => String(n).padStart(2, '0');
const when = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const say = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The mode line: where the jobs run (spec D2). */
export const modeLine = (tray: boolean, desktop: boolean): string =>
  !desktop ? 'Jobs run while this Reins server runs.' : tray ? 'Reins keeps running in the tray, so jobs run when the window is closed.' : 'Jobs run only while Reins is open.';

/** The one line about approval: a job follows the global switch unless it has its own rule, and that holds in its chat only. */
export const autoLine = (on: boolean): string =>
  `Jobs that follow Auto-approve: now ${on ? 'on.' : 'off, so a run waits for you at its first question.'} A job can ask or approve all instead, in its chat only.`;

/** The row's label for a job with its own rule; nothing for one that follows the setting. */
export const approvalWords = (j: { autoApprove?: boolean }): string | undefined => (j.autoApprove === undefined ? undefined : j.autoApprove ? 'approves all' : 'asks');

const APPROVALS = [{ value: 'follow', label: 'Follow Auto-approve' }, { value: 'ask', label: 'Ask me' }, { value: 'all', label: 'Approve all' }];
const approveOf = (j?: { autoApprove?: boolean }) => (j?.autoApprove === undefined ? 'follow' : j.autoApprove ? 'all' : 'ask');

const took = (r: Run): string => {
  if (r.endedAt === undefined) return '';
  const s = Math.max(0, Math.round((r.endedAt - r.at) / 1000));
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
};

const DAYS: Record<string, string> = { '*': '', '1-5': ' on weekdays', '0,6': ' on weekends', '6,0': ' on weekends', '0': ' on Sundays', '7': ' on Sundays', '1': ' on Mondays', '2': ' on Tuesdays', '3': ' on Wednesdays', '4': ' on Thursdays', '5': ' on Fridays', '6': ' on Saturdays' };

/** "every 30 minutes", "at 09:00 on weekdays"; a line it does not know stays as typed. */
export function scheduleWords(text: string): string {
  const s = text.trim();
  const every = /^every\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i.exec(s);
  if (every) { const n = Number(every[1]); const u = every[2]!.toLowerCase()[0]; return `every ${u === 'm' ? plural(n, 'minute') : u === 'h' ? plural(n, 'hour') : plural(n, 'day')}`; }
  const once = /^(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?)$/i.exec(s);
  if (once) { const n = Number(once[1]); const u = once[2]!.toLowerCase()[0]; return `once, in ${u === 'm' ? plural(n, 'minute') : u === 'h' ? plural(n, 'hour') : plural(n, 'day')}`; }
  const cron = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(s);
  if (cron && cron[3]! in DAYS) return `at ${pad(Number(cron[2]))}:${pad(Number(cron[1]))}${DAYS[cron[3]!]}`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return `once, at ${s.replace('T', ' ')}`;
  return s;
}

/** The last run in words: "done, $0.02", "missed x3". */
export function lastWords(j: CronJob): string {
  const r = j.last;
  if (!r) return 'not run yet';
  if (r.status === 'missed') return `missed x${r.count ?? 1}`;
  return `${r.status}${r.costUsd !== undefined ? `, $${r.costUsd.toFixed(2)}` : ''}`;
}

export const act = (id: string, what: 'run' | 'pause' | 'resume') => post(`/api/cron/${encodeURIComponent(id)}/${what}`);
export const remove = (id: string) => del(`/api/cron/${encodeURIComponent(id)}`);

export type FormBody = { name: string; schedule: string; cwd: string; prompt?: string; playbook?: string; provider?: string | null; model?: string | null; effort?: string | null; capUsd?: number | null; autoApprove?: boolean | null; deliver?: string[] };
/** Saves a new job; the words of a refusal come back (the server's, as they are), nothing when it saved. */
export async function createJob(body: FormBody): Promise<string | undefined> {
  try { await post('/api/cron', body); return undefined; } catch (e) { return say(e); }
}
/** Saves the changed fields of a job; the words of a refusal, nothing when it saved. */
export async function updateJob(id: string, body: FormBody): Promise<string | undefined> {
  try { await put(`/api/cron/${encodeURIComponent(id)}`, body); return undefined; } catch (e) { return say(e); }
}
/** Saves what a job does when its time passed while Reins was off; the words of a refusal, nothing when it saved. */
export async function setCatchUp(id: string, catchUp: boolean): Promise<string | undefined> {
  try { await put(`/api/cron/${encodeURIComponent(id)}`, { catchUp }); return undefined; } catch (e) { return say(e); }
}

/** "If missed while Reins is off": Run once now (the default) or Skip. */
export function MissedChoice({ j, onPick }: { j: { catchUp?: boolean }; onPick: (catchUp: boolean) => void }) {
  return (
    <div className="schp-field">If missed while Reins is off
      <Dropdown label="If missed while Reins is off" value={j.catchUp === false ? 'skip' : 'run'} onChange={(v) => onPick(v === 'run')} options={[{ value: 'run', label: 'Run once now' }, { value: 'skip', label: 'Skip' }]} />
    </div>
  );
}

/** The past runs, newest first. A run that goes can be watched; a finished one opens; a deleted chat says so. */
export function RunsFold({ runs, onOpen }: { runs: CronRun[]; onOpen: (id: string) => void }) {
  if (runs.length === 0) return null;
  return (
    <details className="schp-runs">
      <summary>Runs ({runs.length})</summary>
      <ul>
        {[...runs].reverse().map((r) => (
          <li key={r.at}>
            <span className="schp-when">{when(r.at)}</span>
            <span className={`schp-last ${r.status}`}>{r.status}</span>
            {r.costUsd !== undefined && <span>${r.costUsd.toFixed(2)}</span>}
            {took(r) && <span>{took(r)}</span>}
            {r.why && <span className="schp-why">{r.why}</span>}
            {r.sessionId && (r.gone ? <span className="hint">chat deleted</span>
              : <button type="button" className="link" onClick={() => onOpen(r.sessionId!)}>{r.status === 'running' ? 'Watch' : 'Open the chat'}</button>)}
          </li>
        ))}
      </ul>
    </details>
  );
}

function JobRow({ j, started, onOpen, onAct, onEdit, onRemove, onMenu, onMissed }: { j: CronJob; started?: string; onMissed: (catchUp: boolean) => void; onMenu: (e: MouseEvent<HTMLElement>) => void; onOpen: (id: string) => void; onAct: (what: 'run' | 'pause' | 'resume') => void; onEdit: () => void; onRemove: () => void }) {
  const state = j.ended ? 'ended' : j.paused ? 'paused' : undefined;
  const rule = approvalWords(j);
  return (
    <li className="schp-job" onContextMenu={onMenu}>
      <div className="schp-main">
        <b>{j.name}</b>
        <span className="schp-when">{scheduleWords(j.schedule)}</span>
        <span className="schp-next">{state ?? `next ${when(j.nextAt)}`}</span>
        {rule && <span className="schp-next">{rule}</span>}
        <span className={`schp-last ${j.last?.status ?? ''}`}>{lastWords(j)}</span>
        {j.last?.sessionId && !j.last.gone && <button type="button" className="link" onClick={() => onOpen(j.last!.sessionId!)}>Open the chat</button>}
      </div>
      {j.last?.why && <p className="schp-why">{j.last.why}</p>}
      {started && <p className="schp-why" role="status">Started. <button type="button" className="link" onClick={() => onOpen(started)}>Open the chat</button></p>}
      <MissedChoice j={j} onPick={onMissed} />
      <RunsFold runs={j.runs} onOpen={onOpen} />
      <div className="schp-btns">
        <button type="button" onClick={() => onAct('run')}>Run now</button>
        {!j.ended && <button type="button" onClick={() => onAct(j.paused ? 'resume' : 'pause')}>{j.paused ? 'Resume' : 'Pause'}</button>}
        <button type="button" onClick={onEdit}>Edit</button>
        <button type="button" onClick={onRemove}>Remove</button>
      </div>
    </li>
  );
}

/** Model, reasoning and cap for a save. An edit sends null for a cleared field, so the server clears it; a new job leaves it out. */
export function optionFields(editing: boolean, f: { provider: string; model: string; effort: string; cap: string; approve?: string }): Partial<FormBody> {
  const clear = editing ? null : undefined;
  return {
    autoApprove: f.approve === 'ask' ? false : f.approve === 'all' ? true : clear,
    ...(f.model ? { provider: f.provider, model: f.model } : { provider: clear, model: clear }),
    effort: f.effort || clear,
    capUsd: f.cap.trim() ? Number(f.cap) : clear,
  };
}

/** The form. `error` is the server's words for the last save; the page clears it on the next try. */
export function ScheduleForm({ job, folders, providers, deliveries, workflows, error, deliveryError, onFolder, onSave, onCancel }: {
  job?: CronJob; onCancel?: () => void; deliveryError?: string;
  folders: string[]; providers: Provider[]; deliveries: Delivery[]; workflows: Array<{ path: string; name: string }>; error: string;
  onFolder: (cwd: string) => void; onSave: (b: FormBody) => void;
}) {
  const [name, setName] = useState(job?.name ?? '');
  const [schedule, setSchedule] = useState(job?.schedule ?? '');
  const [prompt, setPrompt] = useState(job?.prompt ?? '');
  const [playbook, setPlaybook] = useState(job?.playbook ?? '');
  const [cwd, setCwd] = useState(job?.cwd ?? folders[0] ?? '');
  const [model, setModel] = useState(job?.model ? `${job.provider ?? ''}:${job.model}` : '');
  const [effort, setEffort] = useState(job?.effort ?? '');
  const [cap, setCap] = useState(job?.capUsd !== undefined ? String(job.capUsd) : '');
  const [approve, setApprove] = useState(approveOf(job));
  const [deliver, setDeliver] = useState<string[] | undefined>(job?.deliver);
  const cut = model.indexOf(':');
  const provider = cut > 0 ? model.slice(0, cut) : '';
  const efforts = providers.find((p) => p.id === provider)?.efforts ?? [];
  const models = modelGroups(providers, '', (id) => providers.find((p) => p.id === id)?.ready !== false);
  const picked = (id: string) => (deliver ?? []).includes(id);
  const submit = () => onSave({
    name: name.trim(), schedule: schedule.trim(), cwd: cwd.trim(),
    ...(playbook ? { playbook } : { prompt }),
    ...optionFields(!!job, { provider, model: model ? model.slice(cut + 1) : '', effort, cap, approve }),
    ...(deliver ? { deliver } : {}),
  });
  return (
    <form className="schp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label>Schedule<input value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="every 2h" />
        <span className="hint">One of: 30m (once, after that long), every 2h (repeats), 0 9 * * 1-5 (cron line, local time), 2026-12-08T09:00 (once, local time).</span></label>
      <label>Folder<input list="schp-folders" value={cwd} onChange={(e) => { setCwd(e.target.value); onFolder(e.target.value); }} placeholder="/home/me/project" /></label>
      <datalist id="schp-folders">{folders.map((f) => <option key={f} value={f} />)}</datalist>
      <div className="schp-field">Playbook
        <Dropdown label="Playbook" value={playbook} onChange={setPlaybook} options={[{ value: '', label: 'None, use the prompt' }, ...workflows.map((w) => ({ value: w.path, label: w.name }))]} /></div>
      {!playbook && <label>Prompt<textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></label>}
      <div className="schp-pick">
        <OptionPicker label="Model" options={models} value={model} blank="Chat default" onChange={(v) => { setModel(v); setEffort(''); }} />
        <OptionPicker label="Reasoning" options={efforts} value={effort} blank="Default" onChange={setEffort} />
      </div>
      <div className="schp-field">Approvals
        <Dropdown label="Approvals" value={approve} onChange={setApprove} options={APPROVALS} />
        <span className="hint">Holds in this job's chat only.</span></div>
      <label>Most to spend per run, in dollars (optional)<input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} /></label>
      {deliveries.length > 0 && (
        <fieldset><legend>Tell me when a run ends</legend>
          {deliveries.map((d) => <label key={d.id} className="schp-check"><input type="checkbox" checked={picked(d.id)} onChange={(e) => setDeliver((cur) => (e.target.checked ? [...(cur ?? []), d.id] : (cur ?? []).filter((x) => x !== d.id)))} />{d.label}</label>)}
        </fieldset>
      )}
      {deliveryError && <p className="schp-error" role="alert">{deliveryError}</p>}
      {error && <p className="schp-error" role="alert">{error}</p>}
      <button type="submit">{job ? 'Save job' : 'Add job'}</button>
      {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
    </form>
  );
}

/** The Schedule page: the mode line, the jobs, the form. */
export function SchedulePage({ folders, providers, onOpen }: {
  folders: string[]; providers: Provider[]; onOpen: (sessionId: string) => void;
  /** The open job (`d` of the address). Read by the detail page (W53 T2). */
  detail?: string | null; onDetail?: (id: string | null) => void;
}) {
  const [list, setList] = useState<CronList>({ jobs: [], tray: true, autoApprove: false });
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [workflows, setWorkflows] = useState<Array<{ path: string; name: string }>>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const [deliveryError, setDeliveryError] = useState('');
  const [editing, setEditing] = useState<CronJob | undefined>();
  const reload = () => get<CronList>('/api/cron').then(setList).catch((e) => setNote(say(e)));
  const folder = (cwd: string) => { if (cwd) get<{ workflows: Array<{ path: string; name: string }> }>(`/api/workflows?cwd=${encodeURIComponent(cwd)}`).then((r) => setWorkflows(r.workflows)).catch(() => setWorkflows([])); };
  useEffect(() => {
    void reload();
    const t = setInterval(() => void reload(), 15_000);
    get<{ mods: Array<{ id: string; kind: string; label?: string; enabled?: boolean }> }>('/api/mods')
      .then((r) => setDeliveries(r.mods.filter((m) => m.kind === 'delivery' && m.enabled !== false).map((m) => ({ id: m.id, label: m.label ?? m.id })))).catch((e) => setDeliveryError(`Could not read the delivery list: ${say(e)}`));
    folder(folders[0] ?? '');
    return () => clearInterval(t);
  }, []);
  const run = (p: Promise<unknown>) => p.then(() => { setNote(''); return reload(); }).catch((e) => setNote(say(e)));
  const [started, setStarted] = useState<Record<string, string>>({});
  // Run now reads the new chat's id, so the row can say "Started." and open it.
  const doAct = (id: string, what: 'run' | 'pause' | 'resume') => void run(act(id, what).then((r) => { if (what === 'run') { const sid = (r as { sessionId?: string } | undefined)?.sessionId; if (sid) setStarted((s) => ({ ...s, [id]: sid })); } }));
  const menu = useRowMenu();
  const edit = (j: CronJob) => { setError(''); setEditing(j); folder(j.cwd); };
  // Right-click, Shift+F10 or the menu key on a job. It does what the row's buttons do (so the two never differ); the Remove button stays for the mouse.
  const items = (j: CronJob): MenuItem[] => [
    { label: 'Run now', go: () => doAct(j.id, 'run') },
    ...(j.ended ? [] : [{ label: j.paused ? 'Resume' : 'Pause', go: () => doAct(j.id, j.paused ? 'resume' : 'pause') }]),
    { label: 'Edit', go: () => edit(j) },
    '-',
    { label: 'Delete…', danger: true, confirm: { words: `Delete the job "${j.name}"? Its past chats stay.`, yes: 'Delete', go: () => void run(remove(j.id)) } },
  ];
  return (
    <main className="chat schp" aria-label="Schedule">
      <h2>Schedule</h2>
      <p className="hint">{modeLine(list.tray, isDesktop(navigator.userAgent))}</p>
      <p className="hint">{autoLine(list.autoApprove)}</p>
      {menu.node}
      {note && <p className="schp-error" role="alert">{note}</p>}
      {saved && <p className="hint" role="status">Saved.</p>}
      {list.jobs.length === 0 ? <p className="hint">No scheduled jobs yet.</p> : (
        <ul className="schp-jobs">
          {list.jobs.map((j) => <JobRow key={j.id} j={j} started={started[j.id]} onOpen={onOpen} onAct={(w) => doAct(j.id, w)} onMissed={(c) => void setCatchUp(j.id, c).then((words) => { if (words) { setSaved(false); setNote(words); } else { setNote(''); setSaved(true); void reload(); } })} onEdit={() => edit(j)} onRemove={() => { if (confirm(`Remove ${j.name}? Its past chats stay.`)) void run(remove(j.id)); }} onMenu={(e) => menu.open(e, items(j))} />)}
        </ul>
      )}
      <h3>{editing ? `Edit ${editing.name}` : 'New job'}</h3>
      <ScheduleForm key={editing?.id ?? 'new'} job={editing} folders={folders} providers={providers} deliveries={deliveries} workflows={workflows} error={error} deliveryError={deliveryError} onFolder={folder}
        onCancel={editing ? () => { setError(''); setEditing(undefined); } : undefined}
        onSave={(b) => { setError(''); setSaved(false); void (editing ? updateJob(editing.id, b) : createJob(b)).then((words) => { if (words) setError(words); else { setEditing(undefined); setSaved(true); void reload(); } }); }} />
    </main>
  );
}
