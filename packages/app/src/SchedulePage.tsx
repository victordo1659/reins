import { createContext, useContext, useEffect, useState, type MouseEvent } from 'react';
import type { Job, Run } from '@reins/server/mods/scheduler/jobs.js';
import { ApiError, del, get, post, put } from './api.js';
import { useRowMenu, type MenuItem } from './ContextMenu.js';
import { isDesktop } from './notify.js';
import { Dropdown } from './Dropdown.js';
import { OptionPicker } from './OptionPicker.js';
import type { Provider } from './Chat.js';
import { modelGroups } from './usage.js';
import './schedule-page.css';

export type CronJob = Job & { last?: Run };
export type CronList = { jobs: CronJob[]; tray: boolean; autoApprove: boolean };
type Delivery = { id: string; label: string };

const pad = (n: number) => String(n).padStart(2, '0');
const when = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const say = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The mode line: where the jobs run (spec D2). */
export const modeLine = (tray: boolean, desktop: boolean): string =>
  !desktop ? 'Jobs run while this Reins server runs.' : tray ? 'Reins keeps running in the tray, so jobs run when the window is closed.' : 'Jobs run only while Reins is open.';

/** The one line about approval: runs follow the global switch. */
export const autoLine = (on: boolean): string =>
  on ? 'Runs follow Auto-approve: now on.' : 'Runs follow Auto-approve: now off: a run waits for you at its first question.';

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

export type FormBody = { name: string; schedule: string; cwd: string; prompt?: string; playbook?: string; provider?: string | null; model?: string | null; effort?: string | null; capUsd?: number | null; deliver?: string[] };
/** Saves a new job; the words of a refusal come back (the server's, as they are), nothing when it saved. */
export async function createJob(body: FormBody): Promise<string | undefined> {
  try { await post('/api/cron', body); return undefined; } catch (e) { return say(e); }
}
/** Saves the changed fields of a job; the words of a refusal, nothing when it saved. */
export async function updateJob(id: string, body: FormBody): Promise<string | undefined> {
  try { await put(`/api/cron/${encodeURIComponent(id)}`, body); return undefined; } catch (e) { return say(e); }
}

/** How a row opens its menu: the page owns the menu, the row says which job and how to press one of its own buttons. */
const JobMenu = createContext<(e: MouseEvent<HTMLElement>, j: CronJob, press: (button: string) => void) => void>(() => undefined);

function JobRow({ j, onOpen, onAct, onEdit, onRemove }: { j: CronJob; onOpen: (id: string) => void; onAct: (what: 'run' | 'pause' | 'resume') => void; onEdit: () => void; onRemove: () => void }) {
  const open = useContext(JobMenu);
  const state = j.ended ? 'ended' : j.paused ? 'paused' : undefined;
  return (
    <li className="schp-job" onContextMenu={(e) => { const row = e.currentTarget; open(e, j, (name) => [...row.querySelectorAll<HTMLButtonElement>('.schp-btns button')].find((b) => b.textContent === name)?.click()); }}>
      <div className="schp-main">
        <b>{j.name}</b>
        <span className="schp-when">{scheduleWords(j.schedule)}</span>
        <span className="schp-next">{state ?? `next ${when(j.nextAt)}`}</span>
        <span className={`schp-last ${j.last?.status ?? ''}`}>{lastWords(j)}</span>
        {j.last?.sessionId && <button type="button" className="link" onClick={() => onOpen(j.last!.sessionId!)}>Open the chat</button>}
      </div>
      {j.last?.why && <p className="schp-why">{j.last.why}</p>}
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
export function optionFields(editing: boolean, f: { provider: string; model: string; effort: string; cap: string }): Partial<FormBody> {
  const clear = editing ? null : undefined;
  return {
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
  const [deliver, setDeliver] = useState<string[] | undefined>(job?.deliver);
  const cut = model.indexOf(':');
  const provider = cut > 0 ? model.slice(0, cut) : '';
  const efforts = providers.find((p) => p.id === provider)?.efforts ?? [];
  const models = modelGroups(providers, '', (id) => providers.find((p) => p.id === id)?.ready !== false);
  const picked = (id: string) => (deliver ?? []).includes(id);
  const submit = () => onSave({
    name: name.trim(), schedule: schedule.trim(), cwd: cwd.trim(),
    ...(playbook ? { playbook } : { prompt }),
    ...optionFields(!!job, { provider, model: model ? model.slice(cut + 1) : '', effort, cap }),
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
export function SchedulePage({ folders, providers, onOpen }: { folders: string[]; providers: Provider[]; onOpen: (sessionId: string) => void }) {
  const [list, setList] = useState<CronList>({ jobs: [], tray: true, autoApprove: false });
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [workflows, setWorkflows] = useState<Array<{ path: string; name: string }>>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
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
  const menu = useRowMenu();
  const edit = (j: CronJob) => { setError(''); setEditing(j); folder(j.cwd); };
  // Right-click, Shift+F10 or the menu key on a job. It does what the row's buttons do (so the two never differ); the Remove button stays for the mouse.
  const items = (j: CronJob, press: (button: string) => void): MenuItem[] => [
    { label: 'Run now', go: () => press('Run now') },
    ...(j.ended ? [] : [{ label: j.paused ? 'Resume' : 'Pause', go: () => press(j.paused ? 'Resume' : 'Pause') }]),
    { label: 'Edit', go: () => edit(j) },
    '-',
    { label: 'Delete…', danger: true, confirm: { words: `Delete the job "${j.name}"? Its past chats stay.`, yes: 'Delete', go: () => void run(remove(j.id)) } },
  ];
  return (
    <main className="chat schp">
      <h2>Schedule</h2>
      <p className="hint">{modeLine(list.tray, isDesktop(navigator.userAgent))}</p>
      <p className="hint">{autoLine(list.autoApprove)}</p>
      {menu.node}
      {note && <p className="schp-error" role="alert">{note}</p>}
      {list.jobs.length === 0 ? <p className="hint">No scheduled jobs yet.</p> : (
        <JobMenu.Provider value={(e, j, press) => menu.open(e, items(j, press))}><ul className="schp-jobs">
          {list.jobs.map((j) => <JobRow key={j.id} j={j} onOpen={onOpen} onAct={(w) => void run(act(j.id, w))} onEdit={() => edit(j)} onRemove={() => { if (confirm(`Remove ${j.name}? Its past chats stay.`)) void run(remove(j.id)); }} />)}
        </ul></JobMenu.Provider>
      )}
      <h3>{editing ? `Edit ${editing.name}` : 'New job'}</h3>
      <ScheduleForm key={editing?.id ?? 'new'} job={editing} folders={folders} providers={providers} deliveries={deliveries} workflows={workflows} error={error} deliveryError={deliveryError} onFolder={folder}
        onCancel={editing ? () => { setError(''); setEditing(undefined); } : undefined}
        onSave={(b) => { setError(''); void (editing ? updateJob(editing.id, b) : createJob(b)).then((words) => { if (words) setError(words); else { setEditing(undefined); void reload(); } }); }} />
    </main>
  );
}
